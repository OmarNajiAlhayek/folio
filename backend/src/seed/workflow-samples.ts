import { createSampleSubmission } from './sample-content';
import { DataSource, In } from 'typeorm';
import { minimalPdf } from '../common/minimal-pdf';
import type { RequestUser } from '../common/types/request-user';
import { DiscussionStage } from '../entities/discussion-stage.enum';
import {
  AssignmentStatus,
  ReviewAssignment,
} from '../entities/review-assignment.entity';
import { ReviewRecommendation } from '../entities/review.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';
import { Submission } from '../entities/submission.entity';
import type { User } from '../entities/user.entity';
import type { SeededPress } from '../journals/seed-journals';
import type { SeedEditorRequests } from './accounts';
import type { SeedContext } from './context';
import { assertNoDiscussionsBeforeReset } from './protect-discussions';
import {
  SAMPLE_COMPLETED_META,
  SAMPLE_COMPLETED_TITLE,
  SAMPLE_COPYEDIT_META,
  SAMPLE_COPYEDIT_TITLE,
  SAMPLE_JOURNAL_DEFAULT,
  SAMPLE_JOURNAL_EDUCATION,
  SAMPLE_JOURNAL_ENGINEERING,
  SAMPLE_JOURNAL_LEGAL,
  SAMPLE_DRAFT_META,
  SAMPLE_DRAFT_TITLE,
  SAMPLE_INVITE_PENDING_ASSIGNMENT_SLUG,
  SAMPLE_INVITE_PENDING_LEGACY_TITLE,
  SAMPLE_INVITE_PENDING_META,
  SAMPLE_INVITE_PENDING_TITLE,
  SAMPLE_QUEUE_META,
  SAMPLE_QUEUE_TITLE,
  SAMPLE_REVIEW_META,
  SAMPLE_REVIEW_TITLE,
  SAMPLE_REVISIONS_META,
  SAMPLE_REVISIONS_TITLE,
  sampleJournalMetadata,
  seedJournalId,
} from './sample-content';
import {
  attachStandardFilePackage,
  promoteManuscriptsToReviewPackage,
  sampleMulterFile,
} from './sample-files';

export async function findSampleSubmission(
  dataSource: DataSource,
  authorId: string,
  title: string,
): Promise<Submission | null> {
  return dataSource.getRepository(Submission).findOne({
    where: { authorId, title },
  });
}

/** Re-seed repair: assign again when no pending invite and no active duplicate. */
async function ensureReviewerInviteForSubmission(
  dataSource: DataSource,
  submissionsService: SeedContext['submissionsService'],
  submission: Submission,
  reviewerId: string,
  editorReq: RequestUser,
): Promise<boolean> {
  if (!submission.slug) return false;
  const assignmentRepo = dataSource.getRepository(ReviewAssignment);
  const invited = await assignmentRepo.findOne({
    where: {
      submissionId: submission.id,
      reviewerId,
      status: AssignmentStatus.INVITED,
    },
  });
  if (invited) return false;

  const activeDup = await assignmentRepo.findOne({
    where: {
      submissionId: submission.id,
      reviewerId,
      status: In([AssignmentStatus.INVITED, AssignmentStatus.ACCEPTED]),
    },
  });
  if (activeDup) return false;

  await submissionsService.assignReviewer(
    submission.slug,
    reviewerId,
    editorReq,
  );
  return true;
}

/** Keep dev invite sample on a fixed assignment slug; repair when submission already exists. */
async function ensureInvitePendingReviewerAssignment(
  dataSource: DataSource,
  submissionsService: SeedContext['submissionsService'],
  submission: Submission,
  reviewerId: string,
  editorReq: RequestUser,
): Promise<'ok' | 'pinned' | 'assigned' | false> {
  if (!submission.slug) return false;
  const assignmentRepo = dataSource.getRepository(ReviewAssignment);

  const stable = await assignmentRepo.findOne({
    where: { slug: SAMPLE_INVITE_PENDING_ASSIGNMENT_SLUG },
  });
  if (
    stable &&
    stable.submissionId === submission.id &&
    stable.reviewerId === reviewerId &&
    stable.status === AssignmentStatus.INVITED
  ) {
    return 'ok';
  }

  const invited = await assignmentRepo.findOne({
    where: {
      submissionId: submission.id,
      reviewerId,
      status: AssignmentStatus.INVITED,
    },
  });
  if (invited) {
    if (invited.slug !== SAMPLE_INVITE_PENDING_ASSIGNMENT_SLUG) {
      const slugTaken = await assignmentRepo.exist({
        where: { slug: SAMPLE_INVITE_PENDING_ASSIGNMENT_SLUG },
      });
      if (!slugTaken) {
        invited.slug = SAMPLE_INVITE_PENDING_ASSIGNMENT_SLUG;
        await assignmentRepo.save(invited);
        return 'pinned';
      }
    }
    return 'ok';
  }

  const activeDup = await assignmentRepo.findOne({
    where: {
      submissionId: submission.id,
      reviewerId,
      status: In([AssignmentStatus.INVITED, AssignmentStatus.ACCEPTED]),
    },
  });
  if (activeDup) return false;

  await submissionsService.assignReviewer(
    submission.slug,
    reviewerId,
    editorReq,
    undefined,
    { assignmentSlug: SAMPLE_INVITE_PENDING_ASSIGNMENT_SLUG },
  );
  return 'assigned';
}

/** Draft through copyedit, including invite repair and the education section editor. */
export async function seedWorkflowSamples(options: {
  ctx: SeedContext;
  author: User;
  authorReq: RequestUser;
  reviewer: User;
  regionalReviewer: User;
  copyeditor: User;
  press: SeededPress;
  editors: SeedEditorRequests;
}): Promise<void> {
  const {
    ctx: { dataSource, submissionsService, discussions },
    author,
    authorReq,
    reviewer,
    regionalReviewer,
    copyeditor,
    press,
    editors,
  } = options;
  const editorReq = editors.econj;
  const edujEditorReq = editors.eduj;
  const lawjEditorReq = editors.lawj;
  const engjEditorReq = editors.engj;

  const tDraft = SAMPLE_DRAFT_TITLE;
  const tQueue = SAMPLE_QUEUE_TITLE;
  const tReview = SAMPLE_REVIEW_TITLE;
  const tCompleted = SAMPLE_COMPLETED_TITLE;
  const tRev = SAMPLE_REVISIONS_TITLE;
  const tInvitePending = SAMPLE_INVITE_PENDING_TITLE;
  const tCopyedit = SAMPLE_COPYEDIT_TITLE;

  // 1) Draft + file
  if (!(await findSampleSubmission(dataSource, author.id, tDraft))) {
    const s = await createSampleSubmission(
      dataSource,
      submissionsService,
      author.id,
      {
        title: tDraft,
        abstract:
          'This study proposes a scale for undergraduate digital learning competencies and examines their relationship to academic achievement. The study protocol calls for a survey of 240 students at two Syrian universities and exploratory factor analysis to assess the scale structure.',
        ...sampleJournalMetadata(
          seedJournalId(press, SAMPLE_JOURNAL_EDUCATION),
        ),
        ...SAMPLE_DRAFT_META,
      },
    );
    await attachStandardFilePackage(
      submissionsService,
      s.slug!,
      authorReq,
      minimalPdf(tDraft),
      'draft.pdf',
    );
    console.log(`Seeded: ${tDraft} (draft)`);
  }

  // 2) Submitted — stays in editor queue (no assignment)
  if (!(await findSampleSubmission(dataSource, author.id, tQueue))) {
    const s = await createSampleSubmission(
      dataSource,
      submissionsService,
      author.id,
      {
        title: tQueue,
        abstract:
          'This study compares access policies and article processing charges at ten Arabic peer-reviewed journals publishing economics research from 2020 to 2024. Six journals provided immediate full-text access without charging authors. The study recommends publishing reuse and fee-waiver policies alongside author guidelines.',
        ...sampleJournalMetadata(seedJournalId(press, SAMPLE_JOURNAL_DEFAULT)),
        ...SAMPLE_QUEUE_META,
      },
    );
    await attachStandardFilePackage(
      submissionsService,
      s.slug!,
      authorReq,
      minimalPdf(tQueue),
      'queue.pdf',
    );
    await submissionsService.submit(s.slug!, authorReq);
    console.log(`Seeded: ${tQueue} (submitted)`);
  }

  // 3) Under review — assign reviewer
  if (!(await findSampleSubmission(dataSource, author.id, tReview))) {
    const s = await createSampleSubmission(
      dataSource,
      submissionsService,
      author.id,
      {
        title: tReview,
        abstract:
          'This study compares digital publishing policies at eight Arabic and six international journals, focusing on editorial funding, digital archiving, and open access. Institutional support facilitated free access, while publishing costs were seldom disclosed.',
        ...sampleJournalMetadata(seedJournalId(press, SAMPLE_JOURNAL_DEFAULT)),
        ...SAMPLE_REVIEW_META,
      },
    );
    await attachStandardFilePackage(
      submissionsService,
      s.slug!,
      authorReq,
      minimalPdf(tReview),
      'under-review.pdf',
    );
    await submissionsService.submit(s.slug!, authorReq);
    await promoteManuscriptsToReviewPackage(dataSource, s.id);
    const reviewAssignment = await submissionsService.assignReviewer(
      s.slug!,
      reviewer.id,
      editorReq,
      undefined,
      { emitReviewerInvited: false },
    );
    await submissionsService.acceptReviewInvitation(
      reviewAssignment.slug!,
      reviewer.id,
    );
    console.log(`Seeded: ${tReview} (under_review)`);
  }

  // 4) Completed review
  if (!(await findSampleSubmission(dataSource, author.id, tCompleted))) {
    const s = await createSampleSubmission(
      dataSource,
      submissionsService,
      author.id,
      {
        title: tCompleted,
        abstract:
          'This study compares consent, cross-border data transfers, and controller liability in three Arab legal systems with the principles of the EU General Data Protection Regulation. It identifies differences in transfer conditions and recommends clearer contractual safeguards and procedures for objecting to data processing.',
        ...sampleJournalMetadata(seedJournalId(press, SAMPLE_JOURNAL_LEGAL)),
        ...SAMPLE_COMPLETED_META,
      },
    );
    await attachStandardFilePackage(
      submissionsService,
      s.slug!,
      authorReq,
      minimalPdf(tCompleted),
      'reviewed.pdf',
    );
    await submissionsService.submit(s.slug!, authorReq);
    await promoteManuscriptsToReviewPackage(dataSource, s.id);
    const assignment = await submissionsService.assignReviewer(
      s.slug!,
      regionalReviewer.id,
      lawjEditorReq,
      undefined,
      { emitReviewerInvited: false },
    );
    await submissionsService.acceptReviewInvitation(
      assignment.slug!,
      regionalReviewer.id,
    );
    await submissionsService.submitReview(
      assignment.slug!,
      regionalReviewer.id,
      'المقارنة بين النصوص واضحة، ولا سيما في فقرة نقل البيانات عبر الحدود. يُرجى توحيد طريقة الإحالة إلى المواد القانونية وإضافة تاريخ نفاذ كل تشريع في الجدول الأول.',
      'أوصي بقبول البحث. يمكن استكمال ضبط الإحالات القانونية أثناء التحرير اللغوي.',
      ReviewRecommendation.ACCEPT,
    );
    console.log(`Seeded: ${tCompleted} (under_review + completed assignment)`);
  }

  // 5) Revisions requested
  if (!(await findSampleSubmission(dataSource, author.id, tRev))) {
    const s = await createSampleSubmission(
      dataSource,
      submissionsService,
      author.id,
      {
        title: tRev,
        abstract:
          'This study evaluates immediate feedback in an introductory university statistics course. It compares 118 students in two sections over eight weeks. The immediate-feedback section performed better on quizzes, while final project scores were similar between sections.',
        ...sampleJournalMetadata(
          seedJournalId(press, SAMPLE_JOURNAL_EDUCATION),
        ),
        ...SAMPLE_REVISIONS_META,
      },
    );
    await attachStandardFilePackage(
      submissionsService,
      s.slug!,
      authorReq,
      minimalPdf(tRev),
      'revisions.pdf',
    );
    await submissionsService.submit(s.slug!, authorReq);
    await promoteManuscriptsToReviewPackage(dataSource, s.id);
    const revAssignment = await submissionsService.assignReviewer(
      s.slug!,
      regionalReviewer.id,
      edujEditorReq,
      undefined,
      { emitReviewerInvited: false },
    );
    await submissionsService.acceptReviewInvitation(
      revAssignment.slug!,
      regionalReviewer.id,
    );
    await discussions.create(
      await discussions.scope(revAssignment.slug!, edujEditorReq, true),
      DiscussionStage.REVIEW,
      {
        subject: 'تكافؤ الشعبتين في دراسة التغذية الراجعة',
        body: 'يرجى التحقق من أن الشعبتين تلقتا التكليفات نفسها وخضعتا لمعايير التصحيح ذاتها، والإشارة إلى أي فرق قد يؤثر في المقارنة بين نتائجهما.',
        expectedRound: revAssignment.round,
      },
    );
    const review = await submissionsService.submitReview(
      revAssignment.slug!,
      regionalReviewer.id,
      'يرجى توضيح آلية توزيع الطلاب على الشعبتين وبيان ما إذا استُخدمت معايير التصحيح نفسها. يُرجى أيضاً إضافة عدد المشاركين في كل شعبة إلى الشكل 2.',
      'أوصي بتعديلات جوهرية. قد يؤثر اختلاف التحصيل السابق بين الشعبتين في تفسير النتائج، لذا يلزم بيان كيفية ضبطه في التحليل.',
      ReviewRecommendation.MAJOR_REVISIONS,
    );
    await submissionsService.updateStatus(
      s.slug!,
      edujEditorReq,
      SubmissionStatus.REVISIONS_REQUESTED,
      undefined,
      'يرجى الرد على ملاحظات المحكّم بشأن توزيع المشاركين ومعايير التصحيح، وتوسيع مناقشة حدود المقارنة قبل إعادة الإرسال.',
      { revisionSeverity: 'major', releaseReviewIds: [review.id] },
    );
    await submissionsService.addFile(
      s.slug!,
      authorReq,
      sampleMulterFile('revised-manuscript.pdf', minimalPdf(tRev)),
      'manuscript',
    );
    await submissionsService.submit(s.slug!, authorReq);
    await promoteManuscriptsToReviewPackage(dataSource, s.id);
    await submissionsService.assignReviewer(
      s.slug!,
      regionalReviewer.id,
      edujEditorReq,
      undefined,
      { emitReviewerInvited: false },
    );
    console.log(
      `Seeded: ${tRev} (round1 revisions_requested → author resubmit → round2 same reviewer, invited assignment — accept on dashboard)`,
    );
  } else {
    const existingRev = await findSampleSubmission(dataSource, author.id, tRev);
    if (existingRev) {
      const repaired = await ensureReviewerInviteForSubmission(
        dataSource,
        submissionsService,
        existingRev,
        regionalReviewer.id,
        edujEditorReq,
      );
      if (repaired) {
        console.log(
          `Repaired: ${tRev} (new invited assignment — round-2 invite was missing or already accepted)`,
        );
      }
    }
  }

  // An author still needs to act on this decision in the guide demo.
  const pendingRevisionTitle =
    '[Demo] Study design for formative feedback in large classes';
  if (
    !(await findSampleSubmission(dataSource, author.id, pendingRevisionTitle))
  ) {
    const submission = await createSampleSubmission(
      dataSource,
      submissionsService,
      author.id,
      {
        ...sampleJournalMetadata(
          seedJournalId(press, SAMPLE_JOURNAL_EDUCATION),
        ),
        ...SAMPLE_REVISIONS_META,
        title: pendingRevisionTitle,
        titleAr: 'تصميم دراسة عن التغذية الراجعة التكوينية في الصفوف الكبيرة',
        abstract:
          'This study compares two approaches to formative feedback in a university statistics course. It documents the study design, the duration of the intervention, and the outcomes measured at the end of the course.',
        abstractAr:
          'تقارن الدراسة بين طريقتين لتقديم التغذية الراجعة التكوينية في مقرر جامعي في الإحصاء. وتوثّق تصميم الدراسة، ومدة تطبيق كل طريقة، والنتائج التي قِيست في نهاية المقرر.',
      },
    );
    await attachStandardFilePackage(
      submissionsService,
      submission.slug!,
      authorReq,
      minimalPdf(pendingRevisionTitle),
      'study-design.pdf',
    );
    await submissionsService.submit(submission.slug!, authorReq);
    await submissionsService.updateStatus(
      submission.slug!,
      edujEditorReq,
      SubmissionStatus.REVISIONS_REQUESTED,
      undefined,
      'يرجى تحديد معايير اختيار المشاركين وتوضيح آلية توزيع الطلاب على المجموعتين، مع بيان ما إذا كان التوزيع عشوائياً.',
      { revisionSeverity: 'major' },
    );
    console.log(`Seeded: ${pendingRevisionTitle} (awaiting author revisions)`);
  }

  // Reviewer invite pending — only sample that sends reviewer-invited email during seed
  const legacyInvite = await findSampleSubmission(
    dataSource,
    author.id,
    SAMPLE_INVITE_PENDING_LEGACY_TITLE,
  );
  if (legacyInvite && legacyInvite.title !== tInvitePending) {
    await dataSource.transaction(async (manager) => {
      await assertNoDiscussionsBeforeReset(manager, [legacyInvite.id]);
      await manager.getRepository(ReviewAssignment).delete({
        submissionId: legacyInvite.id,
      });
      await manager.getRepository(Submission).delete(legacyInvite.id);
    });
    console.log(
      `Removed legacy sample "${SAMPLE_INVITE_PENDING_LEGACY_TITLE}" (frees dev invite slug)`,
    );
  }
  if (!(await findSampleSubmission(dataSource, author.id, tInvitePending))) {
    const s = await createSampleSubmission(
      dataSource,
      submissionsService,
      author.id,
      {
        title: tInvitePending,
        abstract:
          'This study compares full-text access and article reuse terms at ten Arabic peer-reviewed journals from 2020 to 2024. It checks licenses displayed on articles against author guidelines and finds considerable variation in reuse terms, including among journals that offer free downloads.',
        ...sampleJournalMetadata(seedJournalId(press, SAMPLE_JOURNAL_DEFAULT)),
        ...SAMPLE_INVITE_PENDING_META,
      },
    );
    await attachStandardFilePackage(
      submissionsService,
      s.slug!,
      authorReq,
      minimalPdf(tInvitePending),
      'invite-pending.pdf',
    );
    await submissionsService.submit(s.slug!, authorReq);
    await promoteManuscriptsToReviewPackage(dataSource, s.id);
    await submissionsService.assignReviewer(
      s.slug!,
      reviewer.id,
      editorReq,
      undefined,
      { assignmentSlug: SAMPLE_INVITE_PENDING_ASSIGNMENT_SLUG },
    );
    console.log(
      `Seeded: ${tInvitePending} (reviewer invited — stable invite URL slug: ${SAMPLE_INVITE_PENDING_ASSIGNMENT_SLUG})`,
    );
  } else {
    const existingInvite = await findSampleSubmission(
      dataSource,
      author.id,
      tInvitePending,
    );
    if (existingInvite) {
      const repaired = await ensureInvitePendingReviewerAssignment(
        dataSource,
        submissionsService,
        existingInvite,
        reviewer.id,
        editorReq,
      );
      if (repaired === 'pinned' || repaired === 'assigned') {
        console.log(
          `Repaired: ${tInvitePending} (${repaired} — invite slug: ${SAMPLE_INVITE_PENDING_ASSIGNMENT_SLUG})`,
        );
      }
    }
  }

  // 6) In copyediting — accepted and assigned to copyeditor, note submitted
  if (!(await findSampleSubmission(dataSource, author.id, tCopyedit))) {
    const s = await createSampleSubmission(
      dataSource,
      submissionsService,
      author.id,
      {
        title: tCopyedit,
        abstract:
          'This paper proposes a routing protocol that uses remaining node energy and link quality to select transmission paths. In a simulated 60-node industrial sensor network under three load levels, it reduced energy use compared with shortest-path routing, with a small increase in response time at the highest load.',
        ...sampleJournalMetadata(
          seedJournalId(press, SAMPLE_JOURNAL_ENGINEERING),
        ),
        ...SAMPLE_COPYEDIT_META,
      },
    );
    await attachStandardFilePackage(
      submissionsService,
      s.slug!,
      authorReq,
      minimalPdf(tCopyedit),
      'copyedit.pdf',
    );
    await submissionsService.submit(s.slug!, authorReq);
    await submissionsService.updateStatus(
      s.slug!,
      engjEditorReq,
      SubmissionStatus.ACCEPTED,
    );
    const ceAssignment = await submissionsService.assignCopyeditor(
      s.slug!,
      copyeditor.id,
      engjEditorReq,
    );
    await submissionsService.submitCopyeditNote(
      ceAssignment.slug!,
      copyeditor.id,
      'وُحّدت ترجمة مصطلح «جودة الوصلة» في الملخص والمتن. يرجى التحقق من كتابة اسم بروتوكول التوجيه بالطريقة نفسها في عنوان الشكل 3 والجدول 2.',
      'النسخة جاهزة للمراجعة النهائية بعد تأكيد المؤلف أسماء البروتوكولات ووحدات القياس.',
    );
    console.log(`Seeded: ${tCopyedit} (copyediting, note submitted)`);
  }
}
