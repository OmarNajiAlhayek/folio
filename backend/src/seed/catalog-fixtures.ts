import type { RequestUser } from '../common/types/request-user';
import { minimalPdf } from '../common/minimal-pdf';
import {
  CopyeditAssignment,
  CopyeditAssignmentStatus,
} from '../entities/copyedit-assignment.entity';
import { DiscussionStage } from '../entities/discussion-stage.enum';
import {
  EditorialBoardMember,
  type EditorialBoardRole,
} from '../entities/editorial-board-member.entity';
import { JournalIssue } from '../entities/journal-issue.entity';
import { JournalSection } from '../entities/journal-section.entity';
import {
  AssignmentStatus,
  ReviewAssignment,
} from '../entities/review-assignment.entity';
import { ReviewDiscussion } from '../entities/review-discussion.entity';
import { Review, ReviewRecommendation } from '../entities/review.entity';
import { SubmissionArticleType } from '../entities/submission-article-type.enum';
import { SubmissionFile } from '../entities/submission-file.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';
import { Submission } from '../entities/submission.entity';
import type { User } from '../entities/user.entity';
import { JOURNAL_CATALOG } from '../journals/journal-catalog';
import {
  ensureStaffMemberships,
  type SeededPress,
} from '../journals/seed-journals';
import { ROLE_SLUGS } from '../rbac/permission-slugs';
import { slugifySubmissionTitle } from '../submissions/slugify-submission-title';
import {
  devOrcid,
  ensureUser,
  toRequestUser,
  type SeededJournalStaff,
} from './accounts';
import {
  catalogManuscript,
  catalogOverlapPassage,
  catalogTopics,
} from './catalog-content';
import type { SeedContext } from './context';
import { addRevisionManuscriptAfterNote } from './published-samples';
import { sampleJournalMetadata } from './sample-content';
import {
  promoteManuscriptsToReviewPackage,
  sampleMulterFile,
} from './sample-files';

export const CATALOG_PASSWORD = 'FolioDemo123!';

const GIVEN_NAMES = ['رنا', 'أيمن', 'ميس', 'سليم', 'ديما', 'طارق', 'غادة'];
const FAMILY_NAMES = [
  'الرفاعي',
  'النجار',
  'الحريري',
  'الزهراني',
  'الصفدي',
  'الصالح',
  'السلمان',
  'الخوري',
  'الحناوي',
];
const UNIVERSITIES = ['جامعة دمشق', 'جامعة حلب', 'جامعة البعث'];

const PUBLISHED_PER_JOURNAL = 10;
type Scenario =
  | 'published'
  | 'draft'
  | 'draft-with-file'
  | 'submitted'
  | 'invited'
  | 'under-review'
  | 'review-completed'
  | 'revisions'
  | 'rejected'
  | 'accepted'
  | 'copyediting'
  | 'retracted';

const SCENARIOS: readonly Scenario[] = [
  ...Array<Scenario>(PUBLISHED_PER_JOURNAL).fill('published'),
  'draft',
  'draft-with-file',
  'submitted',
  'invited',
  'under-review',
  'review-completed',
  'revisions',
  'rejected',
  'accepted',
  'copyediting',
  'retracted',
];

async function seedCatalogPeople(
  ctx: SeedContext,
  slug: string,
  journalIndex: number,
) {
  const createAccount = (role: string, number: number, index: number) =>
    ensureUser(ctx.usersService, ctx.rbacService, {
      email: `${role}${number}.${slug}@folio.dev`,
      password: CATALOG_PASSWORD,
      displayName: `${GIVEN_NAMES[index]} ${FAMILY_NAMES[(journalIndex + index) % FAMILY_NAMES.length]}`,
      roleSlugs: [role],
      profile: {
        affiliation: UNIVERSITIES[(journalIndex + index) % UNIVERSITIES.length],
        orcid: devOrcid(10000 + journalIndex * GIVEN_NAMES.length + index),
        willingToReview: role === ROLE_SLUGS.REVIEWER,
        ...(role === ROLE_SLUGS.REVIEWER
          ? {
              reviewKeywords: catalogTopics(slug)
                .map(([, ar]) => ar)
                .join('، '),
            }
          : {}),
      },
    });
  const authors: User[] = [];
  const reviewers: User[] = [];
  for (const index of [0, 1, 2]) {
    authors.push(await createAccount(ROLE_SLUGS.AUTHOR, index + 1, index));
    reviewers.push(
      await createAccount(ROLE_SLUGS.REVIEWER, index + 1, index + 3),
    );
  }
  const copyeditor = await createAccount(ROLE_SLUGS.COPYEDITOR, 1, 6);
  return { authors, reviewers, copyeditor };
}

async function seedCatalogBoard(
  ctx: SeedContext,
  journalId: string,
  members: ReadonlyArray<readonly [EditorialBoardRole, User]>,
) {
  const repo = ctx.dataSource.getRepository(EditorialBoardMember);
  // Preserve a board that was already filled in by journal staff.
  const existing = await repo.findBy({ journalId });
  const seedOrcids = new Set(members.map(([, user]) => user.orcid));
  if (existing.some((member) => !seedOrcids.has(member.orcid))) return;

  for (const [sortOrder, [role, user]] of members.entries()) {
    if (existing.some((member) => member.orcid === user.orcid)) continue;
    await repo.save(
      repo.create({
        journalId,
        nameAr: user.displayName,
        affiliationAr: user.affiliation,
        orcid: user.orcid,
        role,
        sortOrder,
      }),
    );
  }
}

async function ensureInitialFiles(
  ctx: SeedContext,
  submission: Submission,
  author: RequestUser,
  manuscriptOnly: boolean,
) {
  const files = await ctx.dataSource.getRepository(SubmissionFile).findBy({
    submissionId: submission.id,
  });
  const pdf = minimalPdf(submission.title);
  const packageFiles = [
    ['manuscript', 'manuscript.pdf'],
    ...(!manuscriptOnly
      ? [
          ['cover_letter', 'cover-letter.pdf'],
          ['title_page', 'title-page.pdf'],
        ]
      : []),
  ];
  for (const [kind, filename] of packageFiles) {
    if (files.some((file) => file.kind === kind)) continue;
    await ctx.submissionsService.addFile(
      submission.slug!,
      author,
      sampleMulterFile(filename, pdf),
      kind,
    );
  }
}

async function seedCatalogReview(
  ctx: SeedContext,
  submission: Submission,
  editor: RequestUser,
  reviewer: User,
  scenario: Scenario,
): Promise<Review | null> {
  const { dataSource, submissionsService, discussions } = ctx;
  const assignments = dataSource.getRepository(ReviewAssignment);
  const { id: submissionId, revisionRound: round } = submission;
  const existing = await assignments.findOneBy({
    submissionId,
    reviewerId: reviewer.id,
    round,
  });
  const assignment =
    existing ??
    (await submissionsService.assignReviewer(
      submission.slug!,
      reviewer.id,
      editor,
      undefined,
      {
        emitReviewerInvited: scenario === 'invited',
        editorInstructions: 'يرجى التركيز على ملاءمة المنهج وحدود الاستنتاجات.',
      },
    ));
  if (scenario === 'invited' || assignment.status === AssignmentStatus.DECLINED)
    return null;

  const slug = assignment.slug!;
  if (assignment.status === AssignmentStatus.INVITED) {
    await promoteManuscriptsToReviewPackage(dataSource, submissionId);
    await submissionsService.acceptReviewInvitation(slug, reviewer.id);
  }
  if (scenario === 'under-review') {
    if (assignment.status === AssignmentStatus.COMPLETED) return null;
    const subject = 'توضيح حدود الدراسة';
    if (
      !(await dataSource
        .getRepository(ReviewDiscussion)
        .existsBy({ assignmentId: assignment.id, subject }))
    ) {
      await discussions.create(
        await discussions.scope(slug, editor, true),
        DiscussionStage.REVIEW,
        {
          subject,
          body: 'يرجى التحقق من أن الملخص يعكس حدود المصادر المتاحة، وتحديد ما يمكن تعميمه من النتائج.',
          expectedRound: round,
        },
      );
    }
    return null;
  }
  const reviews = dataSource.getRepository(Review);
  if (assignment.status === AssignmentStatus.COMPLETED) {
    return reviews.findOneByOrFail({ assignmentId: assignment.id });
  }
  const revisions = scenario === 'revisions';
  return submissionsService.submitReview(
    slug,
    reviewer.id,
    revisions
      ? 'يرجى توثيق معايير اختيار المصادر وإضافة فقرة تناقش أثر البيانات الناقصة على النتائج.'
      : 'تتسق الاستنتاجات مع البيانات المتاحة. يُستحسن توضيح مصدر البيانات في ملخص الدراسة.',
    'راجعت اتساق منهج الدراسة مع أسئلتها وحدود الاستنتاجات.',
    revisions
      ? ReviewRecommendation.MAJOR_REVISIONS
      : ReviewRecommendation.ACCEPT,
  );
}

async function seedCatalogCopyedit(
  ctx: SeedContext,
  submission: Submission,
  author: RequestUser,
  editor: RequestUser,
  copyeditor: User,
  issue: JournalIssue,
  scenario: Scenario,
) {
  const { dataSource, submissionsService, discussions } = ctx;
  const slug = submission.slug!;
  const assignments = dataSource.getRepository(CopyeditAssignment);
  let assignment = await assignments.findOneBy({
    submissionId: submission.id,
    copyeditorId: copyeditor.id,
  });
  assignment ??= await submissionsService.assignCopyeditor(
    slug,
    copyeditor.id,
    editor,
  );
  if (assignment.status === CopyeditAssignmentStatus.ACTIVE) {
    await submissionsService.submitCopyeditNote(
      assignment.slug!,
      copyeditor.id,
      'يرجى توحيد المصطلحات بين الملخصين ومراجعة تنسيق المراجع في النسخة النهائية.',
      '',
    );
    assignment = await assignments.findOneByOrFail({ id: assignment.id });
  }
  if (scenario === 'copyediting') return;

  const revisionFilename = 'production-manuscript.pdf';
  const files = dataSource.getRepository(SubmissionFile);
  const revision = {
    submissionId: submission.id,
    kind: 'manuscript',
    originalName: revisionFilename,
  };
  if (assignment.status === CopyeditAssignmentStatus.AWAITING_AUTHOR) {
    if (!(await files.existsBy(revision))) {
      await addRevisionManuscriptAfterNote({
        submissionsService,
        submissionSlug: slug,
        authorReq: author,
        revisionFilename,
        title: submission.title,
      });
    }
    await submissionsService.markCopyeditAuthorReady(
      assignment.slug!,
      author.sub,
    );
  }
  const finalFile = await files.findOneByOrFail(revision);
  await discussions.startProduction(await discussions.scope(slug, editor), [
    copyeditor.id,
  ]);
  await submissionsService.publishSubmission(
    slug,
    editor,
    issue.id,
    finalFile.id,
  );
  if (scenario === 'retracted')
    await submissionsService.retractSubmission(slug, editor);
}

async function seedCatalogManuscript(options: {
  ctx: SeedContext;
  submission: Submission;
  author: RequestUser;
  editor: RequestUser;
  reviewer: User;
  copyeditor: User;
  issue: JournalIssue;
  scenario: Scenario;
}) {
  const { ctx, author, editor, reviewer, copyeditor, issue, scenario } =
    options;
  const { submissionsService } = ctx;
  const {
    DRAFT,
    SUBMITTED,
    UNDER_REVIEW,
    ACCEPTED,
    REJECTED,
    REVISIONS_REQUESTED,
    COPYEDITING,
    PUBLISHED,
  } = SubmissionStatus;
  let { submission } = options;
  const slug = submission.slug!;

  if (submission.status === DRAFT) {
    if (scenario === 'draft') return;
    await ensureInitialFiles(
      ctx,
      submission,
      author,
      scenario === 'draft-with-file',
    );
    if (scenario === 'draft-with-file') return;
    submission = await submissionsService.submit(slug, author);
  }
  if (scenario === 'submitted' || scenario.startsWith('draft')) return;

  if (submission.status === SUBMITTED || submission.status === UNDER_REVIEW) {
    if (submission.revisionRound > 0) return;
    if (scenario === 'rejected') {
      await submissionsService.updateStatus(
        slug,
        editor,
        REJECTED,
        undefined,
        'تحتاج المخطوطة إلى تحديد سؤال البحث وبيان مصادر البيانات قبل النظر فيها للتحكيم.',
      );
      return;
    }
    const review = await seedCatalogReview(
      ctx,
      submission,
      editor,
      reviewer,
      scenario,
    );
    if (!review || scenario === 'review-completed') return;
    if (scenario === 'revisions') {
      await submissionsService.updateStatus(
        slug,
        editor,
        REVISIONS_REQUESTED,
        undefined,
        'يرجى معالجة ملاحظات التحكيم وإرفاق رد يوضح التغييرات.',
        { revisionSeverity: 'major', releaseReviewIds: [review.id] },
      );
      return;
    }
    submission = await submissionsService.updateStatus(
      slug,
      editor,
      ACCEPTED,
      undefined,
      'قُبلت المخطوطة للنشر بعد مراجعة التقرير العلمي.',
      { releaseReviewIds: [review.id] },
    );
  }
  if (scenario === 'accepted') return;
  if (submission.status === ACCEPTED || submission.status === COPYEDITING) {
    await seedCatalogCopyedit(
      ctx,
      submission,
      author,
      editor,
      copyeditor,
      issue,
      scenario,
    );
  } else if (submission.status === PUBLISHED && scenario === 'retracted') {
    await submissionsService.retractSubmission(slug, editor);
  }
}

export async function seedCatalogFixtures(
  ctx: SeedContext,
  press: SeededPress,
  staff: SeededJournalStaff,
) {
  const { dataSource, usersService, rbacService, submissionsService } = ctx;
  const submissions = dataSource.getRepository(Submission);
  const issues = dataSource.getRepository(JournalIssue);
  for (const [journalIndex, entry] of JOURNAL_CATALOG.entries()) {
    const journal = press.journalsBySlug.get(entry.slug);
    const editor = staff.editorReqBySlug.get(entry.slug);
    const sectionEditor = staff.sectionEditorBySlug.get(entry.slug);
    if (!journal || !editor || !sectionEditor || !journal.isActive) continue;

    const chief = await usersService.findById(editor.sub);
    const currentIssue = press.publishedIssueByJournalId.get(journal.id);
    const archiveIssue = await issues.findOneByOrFail({
      journalId: journal.id,
      year: 2025,
      number: 2,
    });
    if (!chief || !currentIssue)
      throw new Error(`Seed: incomplete catalog setup for ${journal.slug}`);

    const { authors, reviewers, copyeditor } = await seedCatalogPeople(
      ctx,
      journal.slug,
      journalIndex,
    );
    await ensureStaffMemberships(
      dataSource,
      [journal],
      [
        ...reviewers.map(({ id }) => ({
          userId: id,
          roleSlug: ROLE_SLUGS.REVIEWER,
        })),
        { userId: copyeditor.id, roleSlug: ROLE_SLUGS.COPYEDITOR },
      ],
    );
    await seedCatalogBoard(ctx, journal.id, [
      ['editor_in_chief', chief],
      ['deputy_editor_in_chief', sectionEditor],
      ['managing_editor', copyeditor],
      ['member', reviewers[0]],
      ['advisory_member', reviewers[1]],
    ]);

    const authorRequests = await Promise.all(
      authors.map(({ id }) => toRequestUser(usersService, rbacService, id)),
    );
    const sections = dataSource.getRepository(JournalSection);
    const research = await sections.findOneByOrFail({
      journalId: journal.id,
      nameEn: 'Research articles',
    });
    const reviews = await sections.findOneByOrFail({
      journalId: journal.id,
      nameEn: 'Reviews',
    });
    for (const [index, scenario] of SCENARIOS.entries()) {
      const authorIndex = index % authors.length;
      const author = authors[authorIndex];
      const content = catalogManuscript(entry.slug, index);
      const section =
        content.articleType === SubmissionArticleType.REVIEW_ARTICLE
          ? reviews
          : research;
      const existing = await submissions.findOneBy({
        journalId: journal.id,
        authorId: author.id,
        slug: slugifySubmissionTitle(content.title),
      });
      const overlapPassage = catalogOverlapPassage(entry.slug, index);
      const abstractAr = [content.abstractAr, overlapPassage]
        .filter(Boolean)
        .join('\n\n');
      // Enrich fixtures from older seed runs if their abstract is still intact.
      if (overlapPassage && existing?.abstractAr === content.abstractAr) {
        await submissions.update(
          { id: existing.id, abstractAr: content.abstractAr },
          { abstractAr },
        );
      }
      const contributor = (user: User) => ({
        fullName: user.displayName,
        email: user.email,
        affiliation: user.affiliation ?? entry.titleAr,
      });
      const primary = contributor(author);
      const metadata = sampleJournalMetadata(journal.id, {
        email: primary.email,
        displayName: primary.fullName,
        affiliation: primary.affiliation,
      });
      const coauthor = authors[(authorIndex + 1) % authors.length];
      try {
        const submission =
          existing ??
          (await submissionsService.create(author.id, {
            ...metadata,
            ...content,
            abstractAr,
            ...(index % 4 === 0
              ? {
                  contributors: [
                    { ...primary, isCorresponding: true, sortOrder: 0 },
                    {
                      ...contributor(coauthor),
                      isCorresponding: false,
                      sortOrder: 1,
                    },
                  ],
                }
              : {}),
            sectionId: section.id,
          }));
        await seedCatalogManuscript({
          ctx,
          submission,
          author: authorRequests[authorIndex],
          editor,
          copyeditor,
          scenario,
          reviewer: reviewers[authorIndex],
          issue: index % 2 === 0 ? archiveIssue : currentIssue,
        });
      } catch (cause) {
        throw new Error(
          `Seed: ${journal.slug} · ${content.title} (${scenario})`,
          {
            cause,
          },
        );
      }
    }
    console.log(
      `Catalog seed: ${journal.slug} · ${SCENARIOS.length} manuscripts · ${PUBLISHED_PER_JOURNAL} published · 7 accounts`,
    );
  }
  console.log(
    `Catalog accounts: author{1–3}.<journal>@folio.dev, reviewer{1–3}.<journal>@folio.dev, copyeditor1.<journal>@folio.dev / ${CATALOG_PASSWORD}`,
  );
}
