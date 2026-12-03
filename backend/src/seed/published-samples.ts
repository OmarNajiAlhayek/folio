import { SubmissionFile } from '../entities/submission-file.entity';
import { createSampleSubmission } from './sample-content';
import { minimalPdf } from '../common/minimal-pdf';
import type { RequestUser } from '../common/types/request-user';
import {
  CopyeditAssignment,
  CopyeditAssignmentStatus,
} from '../entities/copyedit-assignment.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';
import { Submission } from '../entities/submission.entity';
import type { User } from '../entities/user.entity';
import {
  placeSampleForPublication,
  type SeededPress,
} from '../journals/seed-journals';
import type { SeedEditorRequests } from './accounts';
import type { SeedContext } from './context';
import {
  SAMPLE_JOURNAL_DEFAULT,
  SAMPLE_JOURNAL_MEDICAL,
  SAMPLE_PUB1_META,
  SAMPLE_PUB2_META,
  SAMPLE_PUB3_META,
  SAMPLE_PUBLISHED_MEDICAL_TITLE,
  SAMPLE_PUBLISHED_PEER_TITLE,
  SAMPLE_PUBLISHED_TITLE,
  samplePublicationMetadata,
  seedJournalId,
  type SampleMetaOverrides,
} from './sample-content';
import { attachStandardFilePackage, sampleMulterFile } from './sample-files';
import { findSampleSubmission } from './workflow-samples';

/** Ensure revision manuscript `created_at` is strictly after the copyedit note. */
async function sleepForRevisionTimestamp(): Promise<void> {
  await new Promise((r) => setTimeout(r, 25));
}

export async function addRevisionManuscriptAfterNote(options: {
  submissionsService: SeedContext['submissionsService'];
  submissionSlug: string;
  authorReq: RequestUser;
  revisionFilename: string;
  title: string;
}): Promise<void> {
  const {
    submissionsService,
    submissionSlug,
    authorReq,
    revisionFilename,
    title,
  } = options;

  await sleepForRevisionTimestamp();
  await submissionsService.addFile(
    submissionSlug,
    authorReq,
    sampleMulterFile(revisionFilename, minimalPdf(title)),
    'manuscript',
  );
}

async function publishSample(options: {
  ctx: SeedContext;
  submission: Submission;
  editorReq: RequestUser;
  copyeditorId: string;
  revisionFilename: string;
  journalSlug: string;
  press: SeededPress;
}): Promise<void> {
  const {
    ctx: { dataSource, submissionsService, discussions },
    submission,
    editorReq,
    copyeditorId,
    revisionFilename,
    journalSlug,
    press,
  } = options;
  const slug = submission.slug!;
  const issue = await placeSampleForPublication(
    dataSource,
    submission.id,
    journalSlug,
    press,
  );
  const finalFile = await dataSource
    .getRepository(SubmissionFile)
    .findOneByOrFail({
      submissionId: submission.id,
      kind: 'manuscript',
      originalName: revisionFilename,
    });
  await discussions.startProduction(await discussions.scope(slug, editorReq), [
    copyeditorId,
  ]);
  await submissionsService.publishSubmission(
    slug,
    editorReq,
    issue.id,
    finalFile.id,
  );
}

async function resumePublishedSampleSeed(options: {
  ctx: SeedContext;
  author: User;
  authorReq: RequestUser;
  revisionFilename: string;
  editorReq: RequestUser;
  existing: Submission;
  press: SeededPress;
  journalSlug: string;
  logLabel: string;
}): Promise<void> {
  const {
    ctx,
    author,
    authorReq,
    revisionFilename,
    existing,
    editorReq,
    press,
    journalSlug,
    logLabel,
  } = options;
  const { dataSource, submissionsService } = ctx;

  if (!existing.slug) {
    throw new Error(
      `Cannot resume published sample without slug: ${existing.title}`,
    );
  }

  if (existing.status === SubmissionStatus.PUBLISHED) {
    return;
  }

  if (existing.status !== SubmissionStatus.COPYEDITING) {
    throw new Error(
      `Cannot resume published sample "${existing.title}" from status ${existing.status}`,
    );
  }

  const assignment = await dataSource
    .getRepository(CopyeditAssignment)
    .findOne({
      where: { submissionId: existing.id },
      order: { assignedAt: 'DESC' },
    });
  if (!assignment?.slug) {
    throw new Error(`Missing copyedit assignment for "${existing.title}"`);
  }

  if (assignment.status === CopyeditAssignmentStatus.AWAITING_AUTHOR) {
    await addRevisionManuscriptAfterNote({
      submissionsService,
      submissionSlug: existing.slug,
      authorReq,
      revisionFilename,
      title: existing.title,
    });
    await submissionsService.markCopyeditAuthorReady(
      assignment.slug,
      author.id,
    );
  } else if (assignment.status !== CopyeditAssignmentStatus.READY_FOR_REVIEW) {
    throw new Error(
      `Cannot resume published sample "${existing.title}" from assignment status ${assignment.status}`,
    );
  }

  await publishSample({
    ctx,
    submission: existing,
    editorReq,
    copyeditorId: assignment.copyeditorId,
    revisionFilename,
    journalSlug,
    press,
  });
  console.log(`Resumed: ${existing.title} (${logLabel})`);
}

/** Walk the submission through copyediting, production, and publication. */
async function seedPublishedSample(options: {
  ctx: SeedContext;
  author: User;
  authorReq: RequestUser;
  editorReq: RequestUser;
  copyeditor: User;
  title: string;
  abstract: string;
  publicationMeta: SampleMetaOverrides;
  manuscriptFilename: string;
  revisionFilename: string;
  journalSlug: string;
  press: SeededPress;
  logLabel: string;
}): Promise<void> {
  const {
    press,
    ctx,
    author,
    authorReq,
    editorReq,
    copyeditor,
    title,
    abstract,
    publicationMeta,
    manuscriptFilename,
    revisionFilename,
    journalSlug,
    logLabel,
  } = options;
  const { dataSource, submissionsService } = ctx;

  const pdfBytes = minimalPdf(title);
  const existing = await findSampleSubmission(dataSource, author.id, title);
  if (existing) {
    if (existing.status === SubmissionStatus.PUBLISHED) {
      return;
    }
    await resumePublishedSampleSeed({
      ctx,
      author,
      authorReq,
      revisionFilename,
      existing,
      editorReq,
      press,
      journalSlug,
      logLabel,
    });
    return;
  }

  const s = await createSampleSubmission(
    dataSource,
    submissionsService,
    author.id,
    {
      title,
      abstract,
      ...samplePublicationMetadata(
        seedJournalId(press, journalSlug),
        publicationMeta,
      ),
    },
  );
  await attachStandardFilePackage(
    submissionsService,
    s.slug!,
    authorReq,
    pdfBytes,
    manuscriptFilename,
  );
  await submissionsService.submit(s.slug!, authorReq);
  await submissionsService.updateStatus(
    s.slug!,
    editorReq,
    SubmissionStatus.ACCEPTED,
  );
  const ceAssignment = await submissionsService.assignCopyeditor(
    s.slug!,
    copyeditor.id,
    editorReq,
  );
  await submissionsService.submitCopyeditNote(
    ceAssignment.slug!,
    copyeditor.id,
    'رُوجعت عناوين الجداول والإحالات إلى المراجع. يرجى رفع النسخة النهائية بعد اعتماد التعديلات اللغوية.',
    '',
  );
  await addRevisionManuscriptAfterNote({
    submissionsService,
    submissionSlug: s.slug!,
    authorReq,
    revisionFilename,
    title,
  });
  await submissionsService.markCopyeditAuthorReady(
    ceAssignment.slug!,
    author.id,
  );
  await publishSample({
    ctx,
    submission: s,
    editorReq,
    copyeditorId: copyeditor.id,
    revisionFilename,
    journalSlug,
    press,
  });
  console.log(`Seeded: ${title} (${logLabel})`);
}

/** Published catalog articles. Skipped when `SEED_PERF_FIXTURES=1`. */
export async function seedPublishedSamples(options: {
  ctx: SeedContext;
  author: User;
  authorReq: RequestUser;
  copyeditor: User;
  press: SeededPress;
  editors: SeedEditorRequests;
}): Promise<void> {
  const skipPublishedForPerf = process.env.SEED_PERF_FIXTURES === '1';
  if (skipPublishedForPerf) {
    return;
  }

  const { ctx, author, authorReq, copyeditor, press, editors } = options;
  const editorReq = editors.econj;
  const medjEditorReq = editors.medj;

  // 7–9) Published catalog — pub + pub2 share topic/keywords for high embedding similarity
  const tPub = SAMPLE_PUBLISHED_TITLE;
  const tPub2 = SAMPLE_PUBLISHED_PEER_TITLE;
  const tPub3 = SAMPLE_PUBLISHED_MEDICAL_TITLE;

  await seedPublishedSample({
    ctx,
    author,
    authorReq,
    editorReq,
    copyeditor,
    title: tPub,
    abstract:
      'This study analyses publishing guidelines and issue archives at ten Arabic and international journals publishing economics research from 2020 to 2024. It compares university-backed journals with those relying on article processing charges. Institutional support was associated with immediate full-text access at no cost to authors.',
    publicationMeta: SAMPLE_PUB1_META,
    manuscriptFilename: 'published.pdf',
    revisionFilename: 'published-revision.pdf',
    journalSlug: SAMPLE_JOURNAL_DEFAULT,
    press,
    logLabel: 'published',
  });

  await seedPublishedSample({
    ctx,
    author,
    authorReq,
    editorReq,
    copyeditor,
    title: tPub2,
    abstract:
      'This study reviews fees, access conditions, and reuse licenses for economics articles published in ten Arabic peer-reviewed journals from 2020 to 2024. Full-text access was more common than a clear reuse license. The study recommends placing license and fee-waiver terms alongside author guidelines.',
    publicationMeta: SAMPLE_PUB2_META,
    manuscriptFilename: 'published-peer.pdf',
    revisionFilename: 'published-peer-revision.pdf',
    journalSlug: SAMPLE_JOURNAL_DEFAULT,
    press,
    logLabel: 'published, related-articles peer',
  });

  await seedPublishedSample({
    ctx,
    author,
    authorReq,
    editorReq: medjEditorReq,
    copyeditor,
    title: tPub3,
    abstract:
      'This review examines published guidance on informed consent and data confidentiality in small-sample clinical studies at teaching hospitals. It considers how combining age with a rare diagnosis can identify participants and recommends grouping ages and limiting patient-level details in published tables.',
    publicationMeta: SAMPLE_PUB3_META,
    manuscriptFilename: 'published-medical.pdf',
    revisionFilename: 'published-medical-revision.pdf',
    journalSlug: SAMPLE_JOURNAL_MEDICAL,
    press,
    logLabel: 'published, related-articles distant peer',
  });
}
