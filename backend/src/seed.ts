import 'reflect-metadata';
import { config } from 'dotenv';
import { join } from 'path';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from './app.module';
import { AiClientService } from './ai/ai-client.service';
import { ensurePublicationSearchSchema } from './common/ensure-publication-search-schema';
import {
  placeDemoSubmissions,
  seedPressFixtures,
} from './journals/seed-journals';
import { ROLE_SLUGS } from './rbac/permission-slugs';
import {
  assertSeedAllowed,
  describeSeedTarget,
  SeedNotAllowedError,
} from './seed-guard';
import { SubmissionsService } from './submissions/submissions.service';
import { ReviewDiscussionService } from './submissions/review-discussion.service';
import { RbacService } from './rbac/rbac.service';
import { UsersService } from './users/users.service';
import {
  requireSeedEditors,
  seedCoreAccounts,
  seedJournalEditors,
  seedJournalManagers,
} from './seed/accounts';
import {
  seedReviewerMemberships,
  seedJournalSections,
  seedSubmissionSections,
} from './seed/sections';
import type { SeedContext } from './seed/context';
import { seedCatalogFixtures } from './seed/catalog-fixtures';
import { seedPerfFixtures } from './seed/perf-fixtures';
import { seedPublishedSamples } from './seed/published-samples';
import { seedResearcherProfileFixtures } from './seed/researcher-profiles';
import { resetAllDevData, resetSampleSubmissions } from './seed/reset';
import { printSeedSummary } from './seed/summary';
import { seedWorkflowSamples } from './seed/workflow-samples';

config({ path: join(__dirname, '..', '.env') });

async function run() {
  // Before anything touches the database. See seed-guard.ts for why.
  assertSeedAllowed();

  const resetAll = process.env.SEED_RESET_ALL === '1';
  const resetSample =
    !resetAll &&
    (process.env.SEED_RESET_SAMPLE === '1' ||
      process.env.SEED_RESET_DEMO === '1');

  if (resetAll || resetSample) {
    console.log(`Destructive seed confirmed — target ${describeSeedTarget()}`);
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  const dataSource = app.get(DataSource);
  // A separate session holds the lock while services use the application pool.
  const seedLock = new DataSource({
    ...dataSource.options,
    entities: [],
    subscribers: [],
    migrations: [],
    migrationsRun: false,
    synchronize: false,
    extra: { ...(dataSource.options.extra as Record<string, unknown>), max: 1 },
  });
  const lockSession = seedLock.createQueryRunner();
  try {
    await seedLock.initialize();
    const [{ acquired }] = (await lockSession.query(
      'SELECT pg_try_advisory_lock(hashtext($1)) AS acquired',
      ['folio:development-seed'],
    )) as [{ acquired: boolean }];
    if (!acquired)
      throw new Error('A Folio seed is already running for this database');
    if (process.argv.includes('--profiles-only')) {
      await seedResearcherProfileFixtures(dataSource);
    } else {
      await runSeed(app, dataSource, resetAll, resetSample);
    }
  } finally {
    if (seedLock.isInitialized) {
      await lockSession.release();
      await seedLock.destroy();
    }
    await app.close();
  }
}

async function runSeed(
  app: Awaited<ReturnType<typeof NestFactory.createApplicationContext>>,
  dataSource: DataSource,
  resetAll: boolean,
  resetSample: boolean,
) {
  await ensurePublicationSearchSchema(dataSource);
  console.log('Publication catalog search schema ready (FTS + pg_trgm).');

  const usersService = app.get(UsersService);
  const rbacService = app.get(RbacService);
  const submissionsService = app.get(SubmissionsService);
  const aiClient = app.get(AiClientService);
  const ctx: SeedContext = {
    dataSource,
    usersService,
    rbacService,
    submissionsService,
    discussions: app.get(ReviewDiscussionService),
    aiClient,
  };

  if (resetAll) {
    await resetAllDevData(dataSource);
  } else if (resetSample) {
    await resetSampleSubmissions(dataSource);
  }

  await submissionsService.backfillSlugs();

  const accounts = await seedCoreAccounts(ctx);
  const press = await seedPressFixtures(dataSource, [
    { userId: accounts.copyeditor.id, roleSlug: ROLE_SLUGS.COPYEDITOR },
  ]);
  const journalStaff = await seedJournalEditors({ ctx, press });
  await seedJournalManagers({ ctx, press });
  await seedReviewerMemberships(dataSource, press, accounts.reviewers);
  await seedJournalSections(
    dataSource,
    press,
    journalStaff.sectionEditorBySlug,
  );
  const editors = requireSeedEditors(journalStaff);

  await seedWorkflowSamples({
    ctx,
    author: accounts.author,
    authorReq: accounts.authorReq,
    reviewer: accounts.reviewer,
    regionalReviewer: accounts.reviewers[1],
    copyeditor: accounts.copyeditor,
    press,
    editors,
  });
  await seedPublishedSamples({
    ctx,
    author: accounts.author,
    authorReq: accounts.authorReq,
    copyeditor: accounts.copyeditor,
    press,
    editors,
  });

  const placement = await placeDemoSubmissions(
    dataSource,
    press.journalsBySlug,
    press.publishedIssueByJournalId,
  );
  await seedSubmissionSections(dataSource);
  if (process.env.SEED_PERF_FIXTURES !== '1') {
    await seedCatalogFixtures(ctx, press, journalStaff);
    await seedResearcherProfileFixtures(dataSource);
  }

  if (
    process.env.SEED_PERF_FIXTURES !== '1' &&
    aiClient.isSimilarityEnabled()
  ) {
    const indexJobs =
      await submissionsService.enqueueMissingSimilarityIndexJobs();
    console.log(
      `Enqueued ${indexJobs} similarity index job(s) for published [Demo] articles (processed async via RabbitMQ).`,
    );
  }

  printSeedSummary({
    author: accounts.author,
    reviewers: accounts.reviewers,
    copyeditor: accounts.copyeditor,
    press,
    placement,
  });

  if (process.env.SEED_PERF_FIXTURES === '1') {
    await seedPerfFixtures({ ctx, press });
    console.log(
      '  SEED_PERF_FIXTURES=1   — perf/fixtures.json written (npm run seed:perf)',
    );
  }
}

run().catch((e) => {
  // A refused seed is an operator mistake, not a crash — print the reason
  // rather than a stack trace nobody reads.
  if (e instanceof SeedNotAllowedError) {
    console.error(`\n${e.message}\n`);
    process.exit(1);
  }
  console.error(e);
  process.exit(1);
});
