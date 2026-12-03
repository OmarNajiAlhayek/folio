import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { DataSource, In, Like } from 'typeorm';
import { minimalPdf } from '../common/minimal-pdf';
import { ReviewAssignment } from '../entities/review-assignment.entity';
import { Review } from '../entities/review.entity';
import { SubmissionFile } from '../entities/submission-file.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';
import { Submission } from '../entities/submission.entity';
import type { User } from '../entities/user.entity';
import type { CreateSubmissionDto } from '../submissions/dto/create-submission.dto';
import { JOURNAL_FALLBACK_SLUG } from '../journals/journal-catalog';
import {
  ensureStaffMemberships,
  SEEDED_EDITOR_PASSWORD,
  SEEDED_MANAGER_PASSWORD,
  seededEditorEmail,
  seededManagerEmail,
  type SeededPress,
} from '../journals/seed-journals';
import { ROLE_SLUGS } from '../rbac/permission-slugs';
import { ensureUser, toRequestUser } from './accounts';
import type { SeedContext } from './context';
import { assertNoDiscussionsBeforeReset } from './protect-discussions';
import {
  createSampleSubmission,
  SAMPLE_COMPLETED_META,
  SAMPLE_COPYEDIT_META,
  SAMPLE_DRAFT_META,
  SAMPLE_INVITE_PENDING_META,
  SAMPLE_PUB1_META,
  SAMPLE_PUB3_META,
  SAMPLE_REVISIONS_META,
  sampleJournalMetadata,
  type SampleMetaOverrides,
} from './sample-content';
import {
  attachStandardFilePackage,
  promoteManuscriptsToReviewPackage,
} from './sample-files';

const PERF_TITLE_PREFIX = '[Perf]';

const PERF_AUTHOR_EMAIL = 'author@perf.local';
const PERF_AUTHOR_PASSWORD = 'PerfAuthor123!';
const PERF_REVIEWER_PASSWORD = 'PerfReview123!';
const PERF_AUTHOR = {
  email: PERF_AUTHOR_EMAIL,
  displayName: 'لمى حسام مراد',
  affiliation: 'كلية العلوم، جامعة دمشق',
};

const REVIEWER_GIVEN_NAMES = [
  'غادة',
  'مروان',
  'هدى',
  'علي',
  'بتول',
  'نبيل',
  'رشا',
  'هيثم',
  'ميسون',
  'محمود',
];
const REVIEWER_FAMILY_NAMES = [
  'القاضي',
  'شمس الدين',
  'السعدي',
  'الشعار',
  'الجندي',
  'المحمد',
  'العمر',
  'جمعة',
  'الأسعد',
  'حيدر',
];

const CATALOG_STUDIES = [
  {
    title: 'Digital publishing costs in Arabic journals',
    abstract:
      'This study compares journal funding and access policies, including institutional support and publication charges, across ten scholarly journals.',
    ...SAMPLE_PUB1_META,
  },
  {
    title: 'Energy-aware routing in industrial sensor networks',
    abstract:
      'A simulation of 60 wireless sensor nodes compares energy use and response times under three industrial network load levels.',
    ...SAMPLE_COPYEDIT_META,
  },
  {
    title: 'Research ethics in small-sample clinical studies',
    abstract:
      'This review examines published guidance on informed consent and confidentiality in small clinical studies at teaching hospitals.',
    ...SAMPLE_PUB3_META,
  },
];

type PerfFixturesFile = {
  editor: { email: string; password: string };
  manager: { email: string; password: string };
  author: { email: string; password: string };
  reviewSubmit: Array<{
    reviewerEmail: string;
    password: string;
    assignmentSlug: string;
  }>;
  emailPipeline: {
    invites: Array<{ submissionSlug: string; reviewerId: string }>;
  };
  corpusSimilarity: { submissionSlug: string };
  aiGrpcHost: string;
  editorQueue: { slugs: string[]; count: number };
  publishedCatalog: { count: number };
  uploadDraft: { slug: string };
  searchTerms: string[];
};

function perfSubmissionMetadata(
  journalId: string,
  metadata: SampleMetaOverrides & { titleAr: string },
  index?: number,
): Omit<CreateSubmissionDto, 'title' | 'abstract'> {
  return {
    ...sampleJournalMetadata(journalId, PERF_AUTHOR),
    ...metadata,
    titleAr:
      index === undefined
        ? metadata.titleAr
        : `${metadata.titleAr} (${new Intl.NumberFormat('ar-SY').format(index + 1)})`,
  };
}

async function resetPerfSubmissions(dataSource: DataSource): Promise<void> {
  const subRepo = dataSource.getRepository(Submission);
  const perfRows = await subRepo.find({
    where: { title: Like(`${PERF_TITLE_PREFIX}%`) },
    select: ['id'],
  });
  if (perfRows.length === 0) return;
  const ids = perfRows.map((r) => r.id);

  await dataSource.transaction(async (manager) => {
    await assertNoDiscussionsBeforeReset(manager, ids);
    const assignmentRepo = manager.getRepository(ReviewAssignment);
    const assignments = await assignmentRepo.find({
      where: { submissionId: In(ids) },
      select: ['id'],
    });
    const assignmentIds = assignments.map((a) => a.id);
    if (assignmentIds.length > 0) {
      await manager.getRepository(Review).delete({
        assignmentId: In(assignmentIds),
      });
    }
    await assignmentRepo.delete({ submissionId: In(ids) });
    await manager.getRepository(SubmissionFile).delete({
      submissionId: In(ids),
    });
    await manager.getRepository(Submission).delete(ids);
  });
  console.log(`SEED_PERF: removed ${ids.length} prior [Perf] submission(s)`);
}

export async function seedPerfFixtures(options: {
  ctx: SeedContext;
  press: SeededPress;
}): Promise<void> {
  const {
    ctx: { dataSource, usersService, rbacService, submissionsService },
    press,
  } = options;
  await resetPerfSubmissions(dataSource);
  // Load-test rows are not about topic; the catch-all journal keeps them out
  // of the editorial journals a demo actually walks through.
  const perfJournal = press.journalsBySlug.get(JOURNAL_FALLBACK_SLUG);
  if (!perfJournal) {
    throw new Error(
      `Seed: missing performance journal ${JOURNAL_FALLBACK_SLUG}`,
    );
  }
  const perfJournalId = perfJournal.id;
  const reviewCount = Math.max(
    1,
    parseInt(process.env.SEED_PERF_REVIEW_COUNT ?? '20', 10),
  );
  const emailCount = Math.max(
    1,
    parseInt(process.env.SEED_PERF_EMAIL_COUNT ?? '50', 10),
  );
  const queueCount = Math.max(
    0,
    parseInt(process.env.SEED_PERF_QUEUE_COUNT ?? '200', 10),
  );
  const publishedCount = Math.max(
    0,
    parseInt(process.env.SEED_PERF_PUBLISHED_COUNT ?? '100', 10),
  );

  const perfAuthor = await ensureUser(usersService, rbacService, {
    email: PERF_AUTHOR.email,
    password: PERF_AUTHOR_PASSWORD,
    displayName: PERF_AUTHOR.displayName,
    legacyDisplayName: 'Perf Author',
    roleSlugs: [ROLE_SLUGS.AUTHOR],
    profile: { affiliation: PERF_AUTHOR.affiliation, willingToReview: false },
  });
  const editorEmail = seededEditorEmail(perfJournal.slug);
  const perfEditor = await usersService.findByEmail(editorEmail);
  if (!perfEditor) {
    throw new Error(`Seed: missing performance journal editor ${editorEmail}`);
  }

  const authorReq = await toRequestUser(
    usersService,
    rbacService,
    perfAuthor.id,
  );
  const editorReq = await toRequestUser(
    usersService,
    rbacService,
    perfEditor.id,
  );
  const pdfBytes = minimalPdf('Perf fixture manuscript');

  const reviewSubmit: PerfFixturesFile['reviewSubmit'] = [];
  const emailInvites: PerfFixturesFile['emailPipeline']['invites'] = [];
  const editorQueueSlugs: string[] = [];
  const reviewerUsers: User[] = [];

  const totalReviewers = Math.max(reviewCount, emailCount);
  for (let i = 0; i < totalReviewers; i += 1) {
    const email = `reviewer-${i}@perf.local`;
    const reviewer = await ensureUser(usersService, rbacService, {
      email,
      password: PERF_REVIEWER_PASSWORD,
      displayName: `${REVIEWER_GIVEN_NAMES[i % REVIEWER_GIVEN_NAMES.length]} ${REVIEWER_FAMILY_NAMES[Math.floor(i / REVIEWER_GIVEN_NAMES.length) % REVIEWER_FAMILY_NAMES.length]}`,
      legacyDisplayName: `Perf Reviewer ${i}`,
      roleSlugs: [ROLE_SLUGS.REVIEWER],
      profile: {
        affiliation: 'كلية العلوم، جامعة حلب',
        reviewKeywords: 'التحليل الإحصائي، تصميم الدراسات، أخلاقيات البحث',
        willingToReview: true,
      },
    });
    reviewerUsers.push(reviewer);
  }

  await ensureStaffMemberships(
    dataSource,
    [perfJournal],
    reviewerUsers.map(({ id }) => ({
      userId: id,
      roleSlug: ROLE_SLUGS.REVIEWER,
    })),
  );

  for (let i = 0; i < reviewCount; i += 1) {
    const title = `${PERF_TITLE_PREFIX} Immediate feedback in large classes (${i + 1})`;
    const created = await createSampleSubmission(
      dataSource,
      submissionsService,
      perfAuthor.id,
      {
        title,
        abstract:
          'This study compares quiz and final project outcomes among 118 students in two introductory statistics sections over eight weeks of immediate feedback.',
        ...perfSubmissionMetadata(perfJournalId, SAMPLE_REVISIONS_META, i),
      },
    );
    await attachStandardFilePackage(
      submissionsService,
      created.slug!,
      authorReq,
      pdfBytes,
      `perf-review-${i}.pdf`,
    );
    await submissionsService.submit(created.slug!, authorReq);
    await promoteManuscriptsToReviewPackage(dataSource, created.id);
    const slug = created.slug!;
    const reviewer = reviewerUsers[i % reviewerUsers.length];
    const assignmentSlug = `perf-review-submit-${String(i).padStart(2, '0')}`;
    const assignment = await submissionsService.assignReviewer(
      slug,
      reviewer.id,
      editorReq,
      undefined,
      {
        assignmentSlug,
        emitReviewerInvited: false,
      },
    );
    await submissionsService.acceptReviewInvitation(
      assignment.slug!,
      reviewer.id,
    );
    reviewSubmit.push({
      reviewerEmail: reviewer.email,
      password: PERF_REVIEWER_PASSWORD,
      assignmentSlug: assignment.slug!,
    });
  }

  for (let i = 0; i < emailCount; i += 1) {
    const title = `${PERF_TITLE_PREFIX} Article reuse in Arabic journals (${i + 1})`;
    const created = await createSampleSubmission(
      dataSource,
      submissionsService,
      perfAuthor.id,
      {
        title,
        abstract:
          'This study compares full-text access and article reuse terms at ten Arabic peer-reviewed journals from 2020 to 2024.',
        ...perfSubmissionMetadata(perfJournalId, SAMPLE_INVITE_PENDING_META, i),
      },
    );
    await attachStandardFilePackage(
      submissionsService,
      created.slug!,
      authorReq,
      pdfBytes,
      `perf-email-${i}.pdf`,
    );
    await submissionsService.submit(created.slug!, authorReq);
    await promoteManuscriptsToReviewPackage(dataSource, created.id);
    const reviewer = reviewerUsers[i % reviewerUsers.length];
    emailInvites.push({
      submissionSlug: created.slug!,
      reviewerId: reviewer.id,
    });
  }

  const corpusTitle = `${PERF_TITLE_PREFIX} Digital publishing and the knowledge economy`;
  const corpusSubmission = await createSampleSubmission(
    dataSource,
    submissionsService,
    perfAuthor.id,
    {
      title: corpusTitle,
      abstract:
        'This study compares institutional journal funding with article processing charges and their relationship to immediate full-text access.',
      ...perfSubmissionMetadata(perfJournalId, SAMPLE_PUB1_META),
    },
  );
  await attachStandardFilePackage(
    submissionsService,
    corpusSubmission.slug!,
    authorReq,
    pdfBytes,
    'perf-corpus.pdf',
  );
  await submissionsService.submit(corpusSubmission.slug!, authorReq);

  for (let i = 0; i < queueCount; i += 1) {
    const title = `${PERF_TITLE_PREFIX} Data protection in Arab legislation (${i + 1})`;
    const created = await createSampleSubmission(
      dataSource,
      submissionsService,
      perfAuthor.id,
      {
        title,
        abstract:
          'This study compares consent and cross-border transfer provisions from three Arab legal systems with the principles of the EU General Data Protection Regulation.',
        ...perfSubmissionMetadata(perfJournalId, SAMPLE_COMPLETED_META, i),
      },
    );
    await attachStandardFilePackage(
      submissionsService,
      created.slug!,
      authorReq,
      pdfBytes,
      `perf-queue-${i}.pdf`,
    );
    await submissionsService.submit(created.slug!, authorReq);
    await promoteManuscriptsToReviewPackage(dataSource, created.id);
    editorQueueSlugs.push(created.slug!);
  }

  const subRepo = dataSource.getRepository(Submission);
  for (let i = 0; i < publishedCount; i += 1) {
    const { title, abstract, ...metadata } =
      CATALOG_STUDIES[i % CATALOG_STUDIES.length];
    const created = await createSampleSubmission(
      dataSource,
      submissionsService,
      perfAuthor.id,
      {
        title: `${PERF_TITLE_PREFIX} ${title} (${i + 1})`,
        abstract,
        ...perfSubmissionMetadata(perfJournalId, metadata, i),
      },
    );
    await subRepo.update(created.id, {
      status: SubmissionStatus.PUBLISHED,
      publishedAt: new Date(),
    });
  }

  const uploadDraft = await createSampleSubmission(
    dataSource,
    submissionsService,
    perfAuthor.id,
    {
      title: `${PERF_TITLE_PREFIX} Measuring digital learning competencies`,
      abstract:
        'This study proposes a digital learning competency scale for undergraduates at two Syrian universities.',
      ...perfSubmissionMetadata(perfJournalId, SAMPLE_DRAFT_META),
    },
  );

  const fixtures: PerfFixturesFile = {
    editor: { email: editorEmail, password: SEEDED_EDITOR_PASSWORD },
    manager: {
      email: seededManagerEmail(perfJournal.slug),
      password: SEEDED_MANAGER_PASSWORD,
    },
    author: { email: PERF_AUTHOR_EMAIL, password: PERF_AUTHOR_PASSWORD },
    reviewSubmit,
    emailPipeline: { invites: emailInvites },
    corpusSimilarity: { submissionSlug: corpusSubmission.slug! },
    aiGrpcHost: (() => {
      const host = process.env.AI_SERVICE_GRPC_HOST ?? 'localhost';
      const port = process.env.AI_SERVICE_GRPC_PORT ?? '5246';
      return host.includes(':') ? host : `${host}:${port}`;
    })(),
    editorQueue: { slugs: editorQueueSlugs, count: editorQueueSlugs.length },
    publishedCatalog: { count: publishedCount },
    uploadDraft: { slug: uploadDraft.slug! },
    searchTerms: [
      'النشر الرقمي',
      'رسوم النشر',
      'شبكات الاستشعار',
      'كفاءة الطاقة',
      'أخلاقيات البحث',
      'الموافقة المستنيرة',
    ],
  };

  // npm scripts run with cwd = backend/, so ../perf is the repo perf dir.
  // The fallback is three levels up because this file lives in src/seed/.
  const perfDir = existsSync(join(process.cwd(), '..', 'perf'))
    ? join(process.cwd(), '..', 'perf')
    : join(__dirname, '..', '..', '..', 'perf');
  const outPath = join(perfDir, 'fixtures.json');
  if (!existsSync(perfDir)) {
    mkdirSync(perfDir, { recursive: true });
  }
  writeFileSync(outPath, JSON.stringify(fixtures, null, 2));
  console.log(
    `Perf fixtures: wrote ${outPath} (${reviewCount} review-submit, ${emailCount} email invites, ${queueCount} editor-queue, ${publishedCount} published)`,
  );
}
