import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Not, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { Submission } from '../entities/submission.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';
import {
  ReviewAssignment,
  AssignmentStatus,
} from '../entities/review-assignment.entity';
import { Review, ReviewRecommendation } from '../entities/review.entity';
import { User } from '../entities/user.entity';
import { Notification } from '../entities/notification.entity';
import type { AuthorReviewPublicView } from '../reviews/author-review-public.view';
import type { RequestUser } from '../common/types/request-user';
import { assertCallerPermission } from '../common/authorization/permission-checks';
import { PERMISSION_SLUGS, ROLE_SLUGS } from '../rbac/permission-slugs';
import { RbacService } from '../rbac/rbac.service';
import { JournalMembershipService } from '../journals/journal-membership.service';
import { SubmissionRoutingService } from './submission-routing.service';
import { ROUTING_KEY } from '@folio/shared/contracts/email-events';
import type {
  ReviewInvitationAcceptedEvent,
  ReviewInvitationDeclinedEvent,
  ReviewSubmittedEvent,
} from '@folio/shared/contracts/email-events';
import {
  reviewInvitationAcceptedEmailKey,
  reviewInvitationDeclinedEmailKey,
  reviewSubmittedEmailKey,
} from '@folio/shared/messaging/idempotency';
import {
  reviewInvitationAcceptedKey,
  reviewInvitationDeclinedKey,
  reviewSubmittedKey,
} from '../notifications/notification-idempotency';
import { NOTIFICATION_TYPE } from '../notifications/notification-types';
import { SubmissionReviewMethod } from '../entities/submission-review-method.enum';
import { SubmissionFileStage } from '../entities/submission-file-stage.enum';
import { SubmissionFile } from '../entities/submission-file.entity';
import { submissionToViewerJson } from './submission-response.mapper';
import { reviewAssignmentToEditorJson } from './assignment-response.mapper';
import { SubmissionAccessService } from './submission-access.service';
import { SubmissionEventsService } from './submission-events.service';
import { SubmissionFileService } from './submission-file.service';
import {
  assertExpectedReviewRound,
  updateReviewRoundHistory,
} from './review-round-history';
import {
  ACTIVE_REVIEW_STATUSES,
  isAtReviewCapacity,
  isReviewerAvailable,
  reviewerConflictOfInterest,
  utcToday,
} from './reviewer-availability';

@Injectable()
export class ReviewWorkflowService {
  constructor(
    @InjectRepository(Submission)
    private readonly submissionsRepo: Repository<Submission>,
    @InjectRepository(SubmissionFile)
    private readonly filesRepo: Repository<SubmissionFile>,
    @InjectRepository(ReviewAssignment)
    private readonly assignmentsRepo: Repository<ReviewAssignment>,
    @InjectRepository(Review)
    private readonly reviewsRepo: Repository<Review>,
    @InjectRepository(User)
    private readonly usersRepo: Repository<User>,
    private readonly rbacService: RbacService,
    private readonly journalMemberships: JournalMembershipService,
    private readonly routing: SubmissionRoutingService,
    private readonly access: SubmissionAccessService,
    private readonly events: SubmissionEventsService,
    private readonly files: SubmissionFileService,
    private readonly config: ConfigService,
  ) {}

  private appBaseUrl(): string {
    return (
      this.config.get<string>('APP_BASE_URL') ?? 'http://localhost:5240'
    ).replace(/\/+$/, '');
  }

  private async nextAssignmentSlug(submissionSlug: string): Promise<string> {
    for (let i = 0; i < 32; i++) {
      const suffix = randomBytes(4).toString('hex');
      const candidate = `${submissionSlug}--${suffix}`;
      const taken = await this.assignmentsRepo.exist({
        where: { slug: candidate },
      });
      if (!taken) return candidate;
    }
    throw new BadRequestException({
      message: 'Could not allocate assignment slug',
      code: 'VALIDATION_ERROR',
    });
  }

  private async allocateAssignmentSlug(
    submissionSlug: string,
    preferred?: string,
  ): Promise<string> {
    const trimmed = preferred?.trim();
    if (trimmed) {
      const taken = await this.assignmentsRepo.exist({
        where: { slug: trimmed },
      });
      if (taken) {
        throw new BadRequestException({
          message: 'Assignment slug already in use',
          code: 'VALIDATION_ERROR',
        });
      }
      return trimmed;
    }
    return this.nextAssignmentSlug(submissionSlug);
  }

  async updateReviewMethod(
    slug: string,
    user: RequestUser,
    method: SubmissionReviewMethod,
  ): Promise<Submission> {
    const s = await this.access.getBySlugOrThrow(slug);
    await this.access.assertStaffSubmissionScope(s, user);
    this.access.assertSubmissionAllowsReviewConfiguration(s);
    await this.submissionsRepo.save({ id: s.id, reviewMethod: method });
    s.reviewMethod = method;
    return s;
  }

  async updateSubmissionFileStage(
    submissionSlug: string,
    fileId: string,
    user: RequestUser,
    stage: SubmissionFileStage,
  ): Promise<SubmissionFile> {
    const s = await this.access.getBySlugOrThrow(submissionSlug);
    await this.access.assertStaffSubmissionScope(s, user);
    this.access.assertSubmissionAllowsReviewConfiguration(s);
    const file = await this.filesRepo.findOne({
      where: { id: fileId, submissionId: s.id },
    });
    if (!file || file.reviewPackageRound != null) {
      throw new NotFoundException({
        message: 'File not found',
        code: 'NOT_FOUND',
      });
    }
    file.fileStage = stage;
    return this.filesRepo.save(file);
  }

  /**
   * Previously the only checks were "holds review.submit" and "not already
   * assigned", both of which the author passes — a faculty member who is also
   * a reviewer could be invited to review their own paper.
   */
  private assertNoReviewerConflictOfInterest(
    submission: Submission,
    reviewer: User,
  ): void {
    const conflict = reviewerConflictOfInterest(submission, reviewer);
    if (conflict === 'author') {
      throw new BadRequestException({
        message: 'The submitting author cannot review their own manuscript',
        code: 'REVIEWER_CONFLICT_OF_INTEREST',
      });
    }
    if (conflict === 'contributor') {
      throw new BadRequestException({
        message:
          'This user is listed as a contributor on the manuscript and cannot review it',
        code: 'REVIEWER_CONFLICT_OF_INTEREST',
      });
    }
  }

  /**
   * Runs inside the invitation's transaction, after locking the reviewer's
   * user row. Two editors inviting the same reviewer at once would otherwise
   * both count "2 of 3" and both succeed; the lock makes the second wait for
   * the first to commit and then count 3.
   */
  private async assertReviewerCanTakeInvitation(
    em: EntityManager,
    reviewerId: string,
  ): Promise<void> {
    const locked = await em
      .getRepository(User)
      .createQueryBuilder('u')
      .setLock('pessimistic_write')
      .where('u.id = :id', { id: reviewerId })
      .getOne();
    if (!locked) {
      throw new BadRequestException({
        message: 'User is not a reviewer',
        code: 'VALIDATION_ERROR',
      });
    }
    if (!isReviewerAvailable(locked, utcToday())) {
      throw new BadRequestException({
        message: 'This reviewer is currently unavailable for new reviews',
        code: 'REVIEWER_UNAVAILABLE',
      });
    }
    if (locked.reviewerMaxActiveReviews == null) return;
    const activeLoad = await em.getRepository(ReviewAssignment).count({
      where: { reviewerId, status: In([...ACTIVE_REVIEW_STATUSES]) },
    });
    if (isAtReviewCapacity(activeLoad, locked.reviewerMaxActiveReviews)) {
      throw new BadRequestException({
        message: `This reviewer has reached their limit of ${locked.reviewerMaxActiveReviews} concurrent reviews`,
        code: 'REVIEWER_AT_CAPACITY',
      });
    }
  }

  async assignReviewer(
    submissionSlug: string,
    reviewerId: string,
    editor: RequestUser,
    editorFolioLocale?: string,
    options?: {
      assignmentSlug?: string;
      emitReviewerInvited?: boolean;
      expectedRound?: number;
      responseDueAt?: string;
      reviewDueAt?: string;
      editorInstructions?: string;
    },
  ): Promise<ReviewAssignment> {
    assertCallerPermission(
      editor,
      PERMISSION_SLUGS.SUBMISSION_ASSIGN_REVIEWER,
      'Editor role required',
    );
    const submission = await this.access.getBySlugOrThrow(submissionSlug);
    await this.access.assertStaffSubmissionScope(submission, editor);
    assertExpectedReviewRound(
      options?.expectedRound,
      submission.revisionRound ?? 0,
    );
    this.access.assertSubmissionAllowsReviewConfiguration(submission);
    if (!submission.slug) {
      throw new BadRequestException({
        message: 'Submission has no public slug',
        code: 'VALIDATION_ERROR',
      });
    }
    const responseDueAt = options?.responseDueAt
      ? new Date(options.responseDueAt)
      : null;
    const reviewDueAt = options?.reviewDueAt
      ? new Date(options.reviewDueAt)
      : null;
    if (responseDueAt && reviewDueAt && responseDueAt > reviewDueAt) {
      throw new BadRequestException({
        message:
          'The response deadline must be on or before the review deadline.',
        code: 'REVIEWER_DEADLINE_ORDER',
      });
    }
    const submissionId = submission.id;
    const reviewer = await this.usersRepo.findOne({
      where: { id: reviewerId },
    });
    if (
      !reviewer ||
      !(await this.rbacService.userHasPermission(
        reviewerId,
        PERMISSION_SLUGS.REVIEW_SUBMIT,
      ))
    ) {
      throw new BadRequestException({
        message: 'User is not a reviewer',
        code: 'VALIDATION_ERROR',
      });
    }
    this.assertNoReviewerConflictOfInterest(submission, reviewer);
    const inJournal = await this.journalMemberships.filterUserIdsInJournal(
      [reviewerId],
      submission.journalId,
      ROLE_SLUGS.REVIEWER,
    );
    if (inJournal.length === 0) {
      throw new BadRequestException({
        message: 'This reviewer is not a member of this journal',
        code: 'REVIEWER_NOT_IN_JOURNAL',
      });
    }

    const assignmentSlug = await this.allocateAssignmentSlug(
      submission.slug,
      options?.assignmentSlug,
    );

    const pending: Notification[] = [];
    return this.assignmentsRepo.manager
      .transaction(async (em) => {
        await this.assertReviewerCanTakeInvitation(em, reviewerId);
        const round = submission.revisionRound ?? 0;
        const current = await em.getRepository(Submission).findOneOrFail({
          where: { id: submissionId },
          lock: { mode: 'pessimistic_write' },
        });
        assertExpectedReviewRound(round, current.revisionRound ?? 0);
        this.access.assertSubmissionAllowsReviewConfiguration(current);
        const assignmentRepo = em.getRepository(ReviewAssignment);
        const activeDup = await assignmentRepo.findOne({
          where: {
            submissionId,
            reviewerId,
            round,
            status: In([
              AssignmentStatus.INVITED,
              AssignmentStatus.ACCEPTED,
              AssignmentStatus.COMPLETED,
            ]),
          },
        });
        if (activeDup) {
          throw new BadRequestException({
            message: 'Reviewer already assigned in this review round',
            code: 'VALIDATION_ERROR',
          });
        }
        const row = assignmentRepo.create({
          submissionId,
          reviewerId,
          round,
          status: AssignmentStatus.INVITED,
          slug: assignmentSlug,
          assignedById: editor.sub,
          responseDueAt,
          reviewDueAt,
          editorInstructions: options?.editorInstructions ?? '',
        });
        const saved = await assignmentRepo.save(row);
        const emitInvite = options?.emitReviewerInvited !== false;
        if (emitInvite) {
          const n = await this.events.enqueueReviewerInvitedEvent(
            {
              assignment: saved,
              submission: current,
              reviewer,
              editorId: editor.sub,
              editorFolioLocale,
            },
            em,
          );
          if (n) pending.push(n);
        }
        return saved;
      })
      .then((saved) => {
        this.events.emitPendingNotifications(pending);
        return saved;
      });
  }

  async acceptReviewInvitation(
    assignmentSlug: string,
    reviewerId: string,
  ): Promise<Record<string, unknown>> {
    const assignment = await this.assignmentsRepo.findOne({
      where: { slug: assignmentSlug, reviewerId },
      relations: ['submission', 'reviewer'],
    });
    if (!assignment) {
      throw new NotFoundException({
        message: 'Assignment not found',
        code: 'NOT_FOUND',
      });
    }
    if (assignment.status !== AssignmentStatus.INVITED) {
      throw new BadRequestException({
        message: 'Invitation is not pending',
        code: 'VALIDATION_ERROR',
      });
    }
    const reviewer = assignment.reviewer;
    const submissionRow =
      assignment.submission ??
      (await this.submissionsRepo.findOne({
        where: { id: assignment.submissionId },
      }));
    const editorIds =
      submissionRow?.slug && assignment.slug && reviewer
        ? await this.routing.assigneeIds(submissionRow.id)
        : [];
    const pending: Notification[] = [];
    const saved = await this.assignmentsRepo.manager.transaction(async (em) => {
      const currentSubmission = submissionRow
        ? await em.getRepository(Submission).findOneOrFail({
            where: { id: assignment.submissionId },
            lock: { mode: 'pessimistic_write' },
          })
        : null;
      const assignmentRepo = em.getRepository(ReviewAssignment);
      assignment.status = AssignmentStatus.ACCEPTED;
      assignment.respondedAt = new Date();
      const row = await assignmentRepo.save(assignment);
      let underReviewNotification: Notification | null = null;
      if (
        currentSubmission?.status === SubmissionStatus.SUBMITTED &&
        (assignment.round ?? 0) === (currentSubmission.revisionRound ?? 0)
      ) {
        const round = assignment.round ?? 0;
        await this.files.captureReviewPackage(em, currentSubmission.id, round);
        const submittedCycleAt = currentSubmission.updatedAt;
        currentSubmission.status = SubmissionStatus.UNDER_REVIEW;
        currentSubmission.reviewRoundHistory = updateReviewRoundHistory(
          currentSubmission.reviewRoundHistory,
          { round, reviewMethod: currentSubmission.reviewMethod },
        );
        const savedSubmission = await em
          .getRepository(Submission)
          .save(currentSubmission);
        underReviewNotification =
          await this.events.enqueueSubmissionUnderReviewEvent(
            {
              submission: savedSubmission,
              submittedCycleAt,
              trigger: 'reviewer_accept',
              initiatedByUserId: reviewerId,
            },
            em,
          );
      }
      if (underReviewNotification) {
        pending.push(underReviewNotification);
      }
      if (submissionRow?.slug && assignment.slug && reviewer) {
        const submissionSlug = submissionRow.slug;
        const slug = assignment.slug;
        const created = await this.events.notifyAllEditors(em, {
          editorIds,
          type: NOTIFICATION_TYPE.REVIEW_INVITATION_ACCEPTED,
          params: {
            submissionTitle: submissionRow.title,
            reviewerDisplayName: reviewer.displayName,
          },
          href: `/submissions/${submissionSlug}`,
          idempotencyKeyForEditor: (editorId) =>
            `${reviewInvitationAcceptedKey(slug)}:${editorId}`,
          email: {
            routingKey: ROUTING_KEY.reviewInvitationAccepted,
            buildPayload: ({ editor, emailLocale, occurredAt }) => {
              const payload: ReviewInvitationAcceptedEvent = {
                type: 'ReviewInvitationAccepted',
                occurredAt,
                idempotencyKey: reviewInvitationAcceptedEmailKey(
                  slug,
                  editor.id,
                ),
                assignmentSlug: slug,
                submissionSlug,
                submissionTitle: submissionRow.title,
                emailLocale,
                reviewer: {
                  id: reviewer.id,
                  displayName: reviewer.displayName,
                },
                editor: {
                  id: editor.id,
                  email: editor.email,
                  displayName: editor.displayName,
                },
                submissionUrl: `${this.appBaseUrl()}/submissions/${submissionSlug}`,
              };
              return payload as unknown as Record<string, unknown>;
            },
          },
        });
        pending.push(...created);
      }
      return row;
    });
    this.events.emitPendingNotifications(pending);
    // Reviewer-facing: must go through the same masking as every other reviewer
    // screen. `saved.submission` is the raw row and carries authorId,
    // messageForAuthor and constructorContent.
    return this.assignmentToReviewerListJson(saved);
  }

  async declineReviewInvitation(
    assignmentSlug: string,
    reviewerId: string,
  ): Promise<Record<string, unknown>> {
    const assignment = await this.assignmentsRepo.findOne({
      where: { slug: assignmentSlug, reviewerId },
      relations: ['submission', 'reviewer'],
    });
    if (!assignment) {
      throw new NotFoundException({
        message: 'Assignment not found',
        code: 'NOT_FOUND',
      });
    }
    if (assignment.status !== AssignmentStatus.INVITED) {
      throw new BadRequestException({
        message: 'Invitation is not pending',
        code: 'VALIDATION_ERROR',
      });
    }
    const submissionRow = assignment.submission;
    const reviewer = assignment.reviewer;
    const editorIds =
      submissionRow?.slug && assignment.slug && reviewer
        ? await this.routing.assigneeIds(submissionRow.id)
        : [];
    const pending: Notification[] = [];
    const saved = await this.assignmentsRepo.manager.transaction(async (em) => {
      const assignmentRepo = em.getRepository(ReviewAssignment);
      assignment.status = AssignmentStatus.DECLINED;
      assignment.respondedAt = new Date();
      const row = await assignmentRepo.save(assignment);
      if (assignment.slug && reviewer) {
        await this.events.enqueueReviewerResponded(em, {
          assignmentSlug: assignment.slug,
          outcome: 'declined',
          reviewer,
        });
      }
      if (submissionRow?.slug && assignment.slug && reviewer) {
        const submissionSlug = submissionRow.slug;
        const slug = assignment.slug;
        const created = await this.events.notifyAllEditors(em, {
          editorIds,
          type: NOTIFICATION_TYPE.REVIEW_INVITATION_DECLINED,
          params: {
            submissionTitle: submissionRow.title,
            reviewerDisplayName: reviewer.displayName,
          },
          href: `/submissions/${submissionSlug}`,
          idempotencyKeyForEditor: (editorId) =>
            `${reviewInvitationDeclinedKey(slug)}:${editorId}`,
          email: {
            routingKey: ROUTING_KEY.reviewInvitationDeclined,
            buildPayload: ({ editor, emailLocale, occurredAt }) => {
              const payload: ReviewInvitationDeclinedEvent = {
                type: 'ReviewInvitationDeclined',
                occurredAt,
                idempotencyKey: reviewInvitationDeclinedEmailKey(
                  slug,
                  editor.id,
                ),
                assignmentSlug: slug,
                submissionSlug,
                submissionTitle: submissionRow.title,
                emailLocale,
                reviewer: {
                  id: reviewer.id,
                  displayName: reviewer.displayName,
                },
                editor: {
                  id: editor.id,
                  email: editor.email,
                  displayName: editor.displayName,
                },
                submissionUrl: `${this.appBaseUrl()}/submissions/${submissionSlug}`,
              };
              return payload as unknown as Record<string, unknown>;
            },
          },
        });
        pending.push(...created);
      }
      return row;
    });
    this.events.emitPendingNotifications(pending);
    // Same masking as accept — see the note there.
    return this.assignmentToReviewerListJson(saved);
  }

  /**
   * Reviewer roster for one submission.
   *
   * The route guard only proves the caller holds `submission.list_assignments`,
   * which section editors also hold — so the per-submission check is required
   * here, or a section editor could read the roster of any submission outside
   * their own scope. Mapped rather than returned raw: `reviewer` is a `User`.
   */
  async listAssignments(
    submissionSlug: string,
    user: RequestUser,
  ): Promise<Array<Record<string, unknown>>> {
    const sub = await this.access.getBySlugOrThrow(submissionSlug);
    this.access.assertEditorQueueSubmissionVisible(sub);
    await this.access.assertStaffSubmissionScope(sub, user);
    const rows = await this.assignmentsRepo.find({
      where: { submissionId: sub.id },
      relations: ['reviewer'],
      order: { assignedAt: 'ASC', id: 'ASC' },
    });
    return rows.map(reviewAssignmentToEditorJson);
  }

  private assignmentToReviewerListJson(
    a: ReviewAssignment,
  ): Record<string, unknown> {
    const sub = a.submission;
    const payload: Record<string, unknown> = {
      id: a.id,
      slug: a.slug,
      status: a.status,
      /** Review round this invitation belongs to (0 = first round). */
      round: a.round ?? 0,
      assignedAt: a.assignedAt,
      responseDueAt: a.responseDueAt ?? null,
      reviewDueAt: a.reviewDueAt ?? null,
      editorInstructions: a.editorInstructions ?? '',
      assignedBy: a.assignedBy
        ? { id: a.assignedBy.id, displayName: a.assignedBy.displayName }
        : null,
    };
    if (sub) {
      payload.submission = submissionToViewerJson(sub, 'reviewer', a);
      if (sub.journal) {
        payload.journal = {
          titleEn: sub.journal.titleEn,
          titleAr: sub.journal.titleAr,
        };
      }
    }
    return payload;
  }

  async listMyAssignments(
    reviewerId: string,
  ): Promise<Array<Record<string, unknown>>> {
    const rows = await this.assignmentsRepo.find({
      where: { reviewerId },
      relations: [
        'submission',
        'submission.files',
        'submission.author',
        'submission.journal',
      ],
      order: { assignedAt: 'DESC' },
    });
    return rows.map((a) => this.assignmentToReviewerListJson(a));
  }

  async getMyAssignmentBySlug(
    assignmentSlug: string,
    reviewerId: string,
  ): Promise<Record<string, unknown>> {
    const assignment = await this.assignmentsRepo.findOne({
      where: { slug: assignmentSlug },
      relations: [
        'submission',
        'submission.files',
        'submission.author',
        'assignedBy',
        'review',
      ],
    });
    if (!assignment) {
      throw new NotFoundException({
        message: 'Assignment not found',
        code: 'NOT_FOUND',
      });
    }
    if (assignment.reviewerId !== reviewerId) {
      throw new ForbiddenException({
        message: 'This invitation belongs to another reviewer account',
        code: 'FORBIDDEN',
      });
    }
    const payload = this.assignmentToReviewerListJson(assignment);
    const { review, submission } = assignment;
    payload.discussionCanCreate =
      !!submission &&
      assignment.round === submission.revisionRound &&
      (assignment.status === AssignmentStatus.ACCEPTED ||
        assignment.status === AssignmentStatus.COMPLETED);
    if (review) {
      payload.review = {
        id: review.id,
        recommendation: review.recommendation,
        submittedAt: review.submittedAt,
        commentsForAuthor: review.commentsForAuthor,
        commentsToEditorOnly: review.commentsToEditorOnly,
        files: (submission?.files ?? [])
          .filter(
            (file) =>
              file.kind === 'review_response' &&
              file.reviewAssignmentId === assignment.id,
          )
          .map(({ id, originalName }) => ({ id, originalName })),
      };
    }
    return payload;
  }

  async listReviews(submissionSlug: string, user: RequestUser) {
    const submission = await this.submissionsRepo.findOne({
      where: { slug: submissionSlug },
    });
    if (!submission) {
      throw new NotFoundException({
        message: 'Submission not found',
        code: 'NOT_FOUND',
      });
    }
    await this.access.assertCanRead(submission, user);
    const submissionId = submission.id;
    const assignments = await this.assignmentsRepo.find({
      where: { submissionId },
      select: ['id', 'reviewerId', 'round'],
    });
    const ids = assignments.map((a) => a.id);
    if (ids.length === 0) {
      return [];
    }
    if (submission.authorId === user.sub) {
      const reviews = await this.reviewsRepo.find({
        where: { assignmentId: In(ids), releasedToAuthorAt: Not(IsNull()) },
        select: ['id', 'assignmentId', 'commentsForAuthor', 'submittedAt'],
        order: { submittedAt: 'ASC', id: 'ASC' },
      });
      const rounds = new Map(assignments.map((a) => [a.id, a.round ?? 0]));
      return reviews.map(
        ({
          id,
          assignmentId,
          commentsForAuthor,
          submittedAt,
        }): AuthorReviewPublicView => ({
          id,
          round: rounds.get(assignmentId) ?? 0,
          commentsForAuthor,
          submittedAt,
        }),
      );
    }
    const editorial = await this.access.hasEditorialAccess(submission, user);
    const relations = editorial
      ? (['assignment', 'assignment.reviewer'] as const)
      : (['assignment'] as const);
    const reviews = await this.reviewsRepo.find({
      where: { assignmentId: In(ids) },
      relations: [...relations],
    });

    if (editorial) {
      return reviews.map(({ assignment, ...review }) => ({
        ...review,
        assignment: assignment
          ? reviewAssignmentToEditorJson(assignment)
          : undefined,
      }));
    }

    return reviews.filter(
      (r) => r.assignment && r.assignment.reviewerId === user.sub,
    );
  }

  async submitReview(
    assignmentSlug: string,
    reviewerId: string,
    commentsForAuthor: string,
    commentsToEditorOnly: string,
    recommendation: ReviewRecommendation,
  ): Promise<Review> {
    const assignment = await this.assignmentsRepo.findOne({
      where: { slug: assignmentSlug, reviewerId },
      relations: ['submission', 'reviewer'],
    });
    if (!assignment) {
      throw new NotFoundException({
        message: 'Assignment not found',
        code: 'NOT_FOUND',
      });
    }
    if (assignment.status !== AssignmentStatus.ACCEPTED) {
      throw new BadRequestException({
        message: 'Accept the review invitation before submitting',
        code: 'VALIDATION_ERROR',
      });
    }
    const authorPart = (commentsForAuthor ?? '').trim();
    const editorPart = (commentsToEditorOnly ?? '').trim();
    if (
      recommendation !== ReviewRecommendation.ACCEPT &&
      !authorPart &&
      !editorPart
    ) {
      throw new BadRequestException({
        message:
          'For reject or revisions, provide comments for the author and/or confidential comments for the editor',
        code: 'VALIDATION_ERROR',
      });
    }
    const assignmentId = assignment.id;
    const existing = await this.reviewsRepo.findOne({
      where: { assignmentId },
    });
    if (existing) {
      throw new BadRequestException({
        message: 'Review already submitted',
        code: 'VALIDATION_ERROR',
      });
    }
    const submission = assignment.submission;
    const editorIds =
      submission?.slug && assignment.slug
        ? await this.routing.assigneeIds(submission.id)
        : [];
    const pending: Notification[] = [];
    const review = await this.assignmentsRepo.manager.transaction(
      async (em) => {
        const reviewRepo = em.getRepository(Review);
        const assignmentRepo = em.getRepository(ReviewAssignment);
        const row = reviewRepo.create({
          assignmentId,
          commentsForAuthor: authorPart,
          commentsToEditorOnly: editorPart,
          recommendation,
          submittedAt: new Date(),
        });
        await reviewRepo.save(row);
        assignment.status = AssignmentStatus.COMPLETED;
        await assignmentRepo.save(assignment);
        const reviewer = await em.getRepository(User).findOne({
          where: { id: reviewerId },
          select: ['id', 'displayName'],
        });
        if (assignment.slug && reviewer) {
          await this.events.enqueueReviewerResponded(em, {
            assignmentSlug: assignment.slug,
            outcome: 'completed',
            reviewer,
          });
        }
        if (submission?.slug && assignment.slug && reviewer) {
          const submissionSlug = submission.slug;
          const slug = assignment.slug;
          const created = await this.events.notifyAllEditors(em, {
            editorIds,
            type: NOTIFICATION_TYPE.REVIEW_SUBMITTED,
            params: {
              submissionTitle: submission.title,
              reviewerDisplayName: reviewer.displayName,
            },
            href: `/submissions/${submissionSlug}`,
            idempotencyKeyForEditor: (editorId) =>
              `${reviewSubmittedKey(slug)}:${editorId}`,
            email: {
              routingKey: ROUTING_KEY.reviewSubmitted,
              buildPayload: ({ editor, emailLocale, occurredAt }) => {
                const payload: ReviewSubmittedEvent = {
                  type: 'ReviewSubmitted',
                  occurredAt,
                  idempotencyKey: reviewSubmittedEmailKey(slug, editor.id),
                  assignmentSlug: slug,
                  submissionSlug,
                  submissionTitle: submission.title,
                  emailLocale,
                  reviewer: {
                    id: reviewer.id,
                    displayName: reviewer.displayName,
                  },
                  editor: {
                    id: editor.id,
                    email: editor.email,
                    displayName: editor.displayName,
                  },
                  submissionUrl: `${this.appBaseUrl()}/submissions/${submissionSlug}`,
                };
                return payload as unknown as Record<string, unknown>;
              },
            },
          });
          pending.push(...created);
        }
        return row;
      },
    );
    this.events.emitPendingNotifications(pending);
    return this.reviewsRepo.findOneOrFail({
      where: { assignmentId: review.assignmentId },
      relations: ['assignment'],
    });
  }

  /** Used by seed backfill for legacy assignment rows without slugs. */
  async allocateAssignmentSlugForSeed(submissionSlug: string): Promise<string> {
    return this.nextAssignmentSlug(submissionSlug);
  }
}
