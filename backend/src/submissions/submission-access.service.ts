import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { Submission } from '../entities/submission.entity';
import { SubmissionStatus } from '../entities/submission-status.enum';
import {
  ReviewAssignment,
  AssignmentStatus,
} from '../entities/review-assignment.entity';
import { CopyeditAssignment } from '../entities/copyedit-assignment.entity';
import { SectionEditorAssignment } from '../entities/section-editor-assignment.entity';
import { hasPermission } from '../common/authorization/permission-checks';
import type { RequestUser } from '../common/types/request-user';
import { JournalMembershipService } from '../journals/journal-membership.service';
import { PERMISSION_SLUGS, ROLE_SLUGS } from '../rbac/permission-slugs';
import { submissionToViewerJson } from './submission-response.mapper';
import type { SubmissionViewerRole } from './submission-viewer-role';
import { REVIEW_CONFIGURATION_STATUSES } from './submission-workflow.constants';
import { submissionConflictOfInterest } from './reviewer-availability';

const JOURNAL_OUT_OF_SCOPE = 'JOURNAL_OUT_OF_SCOPE';

function isJournalOutOfScope(err: unknown): err is ForbiddenException {
  if (!(err instanceof ForbiddenException)) return false;
  const body = err.getResponse();
  return (
    typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    (body as { code?: unknown }).code === JOURNAL_OUT_OF_SCOPE
  );
}

@Injectable()
export class SubmissionAccessService {
  constructor(
    @InjectRepository(Submission)
    private readonly submissionsRepo: Repository<Submission>,
    @InjectRepository(ReviewAssignment)
    private readonly assignmentsRepo: Repository<ReviewAssignment>,
    @InjectRepository(CopyeditAssignment)
    private readonly copyeditAssignmentsRepo: Repository<CopyeditAssignment>,
    @InjectRepository(SectionEditorAssignment)
    private readonly sectionAssignmentsRepo: Repository<SectionEditorAssignment>,
    private readonly journalMemberships: JournalMembershipService,
  ) {}

  /** Sync caller slug check — same source as {@link PermissionsGuard}. */
  hasPerm(user: RequestUser, slug: string): boolean {
    return hasPermission(user, slug);
  }

  /** True when the caller is the submitting author or a listed contributor. */
  private isSubmissionAuthorOrContributor(
    submission: Submission,
    user: RequestUser,
  ): boolean {
    return (
      submissionConflictOfInterest(submission, {
        id: user.sub,
        email: user.email,
      }) !== null
    );
  }

  viewerRole(submission: Submission, user: RequestUser): SubmissionViewerRole {
    // Always treat the submitting author as 'author' on their own paper, even
    // if they also hold editor/section-editor/copyeditor/reviewer roles.
    if (submission.authorId === user.sub) {
      return 'author';
    }
    if (
      !this.isSubmissionAuthorOrContributor(submission, user) &&
      this.hasPerm(user, PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE)
    ) {
      return 'editor';
    }
    if (
      this.hasPerm(user, PERMISSION_SLUGS.COPYEDIT_SUBMIT_NOTE) &&
      submission.copyeditAssignments?.some((a) => a.copyeditorId === user.sub)
    ) {
      return 'copyeditor';
    }
    if (
      !this.isSubmissionAuthorOrContributor(submission, user) &&
      this.hasPerm(user, PERMISSION_SLUGS.SUBMISSION_VIEW_SECTION_QUEUE)
    ) {
      return 'section_editor';
    }
    return 'reviewer';
  }

  /** Drafts are author-only until submit; editor queue must not read them by slug. */
  assertEditorQueueSubmissionVisible(submission: Submission): void {
    if (submission.status === SubmissionStatus.DRAFT) {
      throw new NotFoundException({
        message: 'Submission not found',
        code: 'NOT_FOUND',
      });
    }
  }

  /**
   * Staff may act on a submission only inside the journals the queue already
   * shows. An editor-in-chief or journal manager needs a membership on this
   * journal. A section editor needs an assignment row on this paper.
   *
   * Author, reviewer, and copyeditor checks stay in {@link assertCanRead}.
   * This helper does not grant those roles a journal.
   */
  async assertStaffSubmissionScope(
    submission: Submission,
    user: RequestUser,
  ): Promise<void> {
    if (this.isSubmissionAuthorOrContributor(submission, user)) {
      throw new ForbiddenException({
        message: 'You cannot perform editorial actions on your own submission',
        code: 'AUTHOR_CONFLICT_OF_INTEREST',
      });
    }
    if (await this.staffSubmissionInScope(submission, user)) return;
    throw new ForbiddenException({
      message: 'This submission is outside your journal scope',
      code: JOURNAL_OUT_OF_SCOPE,
    });
  }

  async assertCanRead(
    submission: Submission,
    user: RequestUser,
  ): Promise<void> {
    // The submitting author can always read their own submission (including drafts),
    // even if they also hold editor/section-editor roles.
    if (submission.authorId === user.sub) {
      return;
    }
    // Out-of-scope editors still fall through, so an editor who is also the
    // assigned reviewer or the assigned copyeditor keeps that path.
    let editorOutOfScope: ForbiddenException | null = null;
    if (this.hasPerm(user, PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE)) {
      this.assertEditorQueueSubmissionVisible(submission);
      try {
        await this.assertStaffSubmissionScope(submission, user);
        return;
      } catch (err) {
        if (!isJournalOutOfScope(err)) throw err;
        editorOutOfScope = err;
      }
    }
    const assigned = await this.assignmentsRepo.exists({
      where: {
        submissionId: submission.id,
        reviewerId: user.sub,
        status: In([AssignmentStatus.ACCEPTED, AssignmentStatus.COMPLETED]),
      },
    });
    if (assigned && this.hasPerm(user, PERMISSION_SLUGS.REVIEW_SUBMIT)) {
      return;
    }
    if (this.hasPerm(user, PERMISSION_SLUGS.COPYEDIT_SUBMIT_NOTE)) {
      const copyeditAssigned = await this.copyeditAssignmentsRepo.exists({
        where: { submissionId: submission.id, copyeditorId: user.sub },
      });
      if (copyeditAssigned) return;
    }
    if (this.hasPerm(user, PERMISSION_SLUGS.SUBMISSION_VIEW_SECTION_QUEUE)) {
      this.assertEditorQueueSubmissionVisible(submission);
      try {
        await this.assertStaffSubmissionScope(submission, user);
        return;
      } catch (err) {
        if (!isJournalOutOfScope(err)) throw err;
        if (!editorOutOfScope) editorOutOfScope = err;
      }
    }
    if (editorOutOfScope) throw editorOutOfScope;
    throw new ForbiddenException({
      message: 'Cannot access this submission',
      code: 'FORBIDDEN',
    });
  }

  /**
   * Journals whose whole queue this user sees: editor-in-chief seats and
   * journal-manager seats. Section editors are not included; they see
   * assigned papers only ({@link assignedSubmissionIds}).
   */
  async editorQueueJournalIds(user: RequestUser): Promise<string[]> {
    const ids = new Set<string>();
    if (user.roleSlugs.includes(ROLE_SLUGS.EDITOR)) {
      for (const id of await this.journalMemberships.listJournalIdsForUser(
        user.sub,
        ROLE_SLUGS.EDITOR,
      )) {
        ids.add(id);
      }
    }
    if (user.roleSlugs.includes(ROLE_SLUGS.JOURNAL_MANAGER)) {
      for (const id of await this.journalMemberships.listJournalIdsForUser(
        user.sub,
        ROLE_SLUGS.JOURNAL_MANAGER,
      )) {
        ids.add(id);
      }
    }
    return [...ids];
  }

  /** Papers assigned to this section editor. Empty when they lack the role. */
  async assignedSubmissionIds(user: RequestUser): Promise<string[]> {
    if (!this.hasPerm(user, PERMISSION_SLUGS.SUBMISSION_VIEW_SECTION_QUEUE)) {
      return [];
    }
    const rows = await this.sectionAssignmentsRepo.find({
      where: { sectionEditorId: user.sub },
      select: ['submissionId'],
    });
    return rows.map((row) => row.submissionId);
  }

  /**
   * Editor-in-chief and journal manager record a decision by role.
   * A section editor records only when the assignment snapshot allows it.
   */
  async canRecordDecision(
    submission: Submission,
    user: RequestUser,
    em?: EntityManager,
  ): Promise<boolean> {
    if (this.isSubmissionAuthorOrContributor(submission, user)) return false;
    if (!submission.journalId) return false;
    const memberships = em
      ? this.journalMemberships.forTransaction(em)
      : this.journalMemberships;
    if (user.roleSlugs.includes(ROLE_SLUGS.EDITOR)) {
      const chiefs = await memberships.listJournalIdsForUser(
        user.sub,
        ROLE_SLUGS.EDITOR,
      );
      if (chiefs.includes(submission.journalId)) return true;
    }
    if (user.roleSlugs.includes(ROLE_SLUGS.JOURNAL_MANAGER)) {
      const managers = await memberships.listJournalIdsForUser(
        user.sub,
        ROLE_SLUGS.JOURNAL_MANAGER,
      );
      if (managers.includes(submission.journalId)) return true;
    }
    const assignments =
      em?.getRepository(SectionEditorAssignment) ?? this.sectionAssignmentsRepo;
    const row = await assignments.findOne({
      where: { submissionId: submission.id, sectionEditorId: user.sub },
      select: ['id', 'canRecordDecision'],
    });
    return row?.canRecordDecision === true;
  }

  /**
   * Editor-in-chief, journal manager, or assigned section editor, and only
   * inside the journals or papers that queue already shows. An editor who
   * can read a paper solely as its author does not get the editorial view.
   */
  async hasEditorialAccess(
    submission: Submission,
    user: RequestUser,
  ): Promise<boolean> {
    if (
      !this.hasPerm(user, PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE) &&
      !this.hasPerm(user, PERMISSION_SLUGS.SUBMISSION_VIEW_SECTION_QUEUE)
    ) {
      return false;
    }
    return this.staffSubmissionInScope(submission, user);
  }

  /** Reviewer members of one journal. Suggestions and invitations use this pool. */
  reviewerIdsForJournal(journalId: string): Promise<string[]> {
    return this.journalMemberships.listUserIdsForJournal(
      journalId,
      ROLE_SLUGS.REVIEWER,
    );
  }

  async assertCanRecordDecision(
    submission: Submission,
    user: RequestUser,
  ): Promise<void> {
    if (await this.canRecordDecision(submission, user)) return;
    throw new ForbiddenException({
      message:
        'You can recommend a decision on this submission, not record one',
      code: 'RECOMMEND_ONLY',
    });
  }

  /**
   * Editor-in-chief and journal-manager journals, then an assignment row
   * for a section editor. Author, reviewer, and copyeditor checks stay in
   * {@link assertCanRead}.
   */
  private async staffSubmissionInScope(
    submission: Submission,
    user: RequestUser,
  ): Promise<boolean> {
    if (this.isSubmissionAuthorOrContributor(submission, user)) return false;
    if (!submission.journalId) return false;
    const journalIds = await this.editorQueueJournalIds(user);
    if (journalIds.includes(submission.journalId)) return true;
    if (!this.hasPerm(user, PERMISSION_SLUGS.SUBMISSION_VIEW_SECTION_QUEUE)) {
      return false;
    }
    return this.sectionAssignmentsRepo.exists({
      where: { submissionId: submission.id, sectionEditorId: user.sub },
    });
  }

  async getBySlugOrThrow(slug: string): Promise<Submission> {
    const s = await this.submissionsRepo.findOne({ where: { slug } });
    if (!s) {
      throw new NotFoundException({
        message: 'Submission not found',
        code: 'NOT_FOUND',
      });
    }
    return s;
  }

  async getBySlugForAuthor(
    slug: string,
    authorId: string,
  ): Promise<Submission | null> {
    const s = await this.submissionsRepo.findOne({ where: { slug } });
    if (!s || s.authorId !== authorId) return null;
    return s;
  }

  assertSubmissionAllowsReviewConfiguration(submission: Submission): void {
    if (!REVIEW_CONFIGURATION_STATUSES.includes(submission.status)) {
      throw new BadRequestException({
        message:
          'Peer review can only be configured while the submission is submitted or under review',
        code: 'VALIDATION_ERROR',
      });
    }
  }

  async findOneForUser(
    slug: string,
    user: RequestUser,
  ): Promise<Record<string, unknown>> {
    const s = await this.submissionsRepo.findOne({
      where: { slug },
      relations: [
        'files',
        'author',
        'reviewAssignments',
        'reviewAssignments.reviewer',
        // Needed for the author's anonymized review-progress timeline.
        'reviewAssignments.review',
        'copyeditAssignments',
        'section',
        'sectionEditorAssignments',
        'sectionEditorAssignments.sectionEditor',
      ],
    });
    if (!s) {
      throw new NotFoundException({
        message: 'Submission not found',
        code: 'NOT_FOUND',
      });
    }
    await this.assertCanRead(s, user);
    let role = this.viewerRole(s, user);
    if (
      (role === 'editor' || role === 'section_editor') &&
      !(await this.hasEditorialAccess(s, user))
    ) {
      role =
        s.copyeditAssignments?.some(
          (assignment) => assignment.copyeditorId === user.sub,
        ) && this.hasPerm(user, PERMISSION_SLUGS.COPYEDIT_SUBMIT_NOTE)
          ? 'copyeditor'
          : 'reviewer';
    }
    const latestAssignment = (s.reviewAssignments ?? [])
      .filter(
        (assignment) =>
          assignment.reviewerId === user.sub &&
          (assignment.status === AssignmentStatus.ACCEPTED ||
            assignment.status === AssignmentStatus.COMPLETED),
      )
      .sort((a, b) => (b.round ?? 0) - (a.round ?? 0))[0];
    const json = submissionToViewerJson(s, role, latestAssignment);
    json.viewerCanRecordDecision = await this.canRecordDecision(s, user);
    const canUseEditorQueue = this.hasPerm(
      user,
      PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE,
    );
    json.viewerCanUseCorpusSimilarity =
      s.authorId !== user.sub &&
      (canUseEditorQueue ||
        (latestAssignment != null &&
          !this.hasPerm(user, PERMISSION_SLUGS.COPYEDIT_SUBMIT_NOTE)));
    json.viewerRole = role;
    return json;
  }
}
