import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Submission } from '../entities/submission.entity';
import {
  AssignmentStatus,
  ReviewAssignment,
} from '../entities/review-assignment.entity';
import { User } from '../entities/user.entity';
import type { RequestUser } from '../common/types/request-user';
import { PERMISSION_SLUGS, ROLE_SLUGS } from '../rbac/permission-slugs';
import { RbacService } from '../rbac/rbac.service';
import { JournalMembershipService } from '../journals/journal-membership.service';
import { SubmissionAccessService } from './submission-access.service';
import {
  reviewerHistoryScope,
  type ReviewerHistoryScope,
} from './reviewer-history-scope';
import {
  ACTIVE_REVIEW_STATUSES,
  reviewerAvailabilityView,
  reviewerBlockReason,
  reviewerConflictOfInterest,
  utcToday,
  type ReviewerAvailabilityView,
  type ReviewerBlockReason,
} from './reviewer-availability';

export type ReviewerStatsSummary = {
  invitations: number;
  /** Took the work on: `accepted` or `completed`. */
  accepted: number;
  declined: number;
  completed: number;
  /** accepted / (accepted + declined); null until they have answered one. */
  acceptanceRate: number | null;
  avgDaysToRespond: number | null;
  avgDaysToComplete: number | null;
  /** Completed reviews that met their due date, among those that had one. */
  onTimeRate: number | null;
  lastCompletedAt: string | null;
};

export type ReviewerDirectoryEntry = {
  id: string;
  displayName: string;
  email: string;
  affiliation: string | null;
  orcid: string | null;
  reviewKeywords: string | null;
  availability: ReviewerAvailabilityView;
  /** `max` null is no limit. */
  capacity: { active: number; max: number | null };
  stats: ReviewerStatsSummary;
  /** Latest assignment status on *this* manuscript, if any. */
  thisSubmissionStatus: string | null;
  conflictOfInterest: boolean;
  blockReason: ReviewerBlockReason | null;
};

export type ReviewerRecentAssignment = {
  assignmentId: string;
  status: string;
  assignedAt: string;
  respondedAt: string | null;
  reviewDueAt: string | null;
  submittedAt: string | null;
  recommendation: string | null;
  journal: { slug: string; titleEn: string; titleAr: string } | null;
  submission: { slug: string | null; title: string } | null;
};

export type ReviewerDetail = ReviewerDirectoryEntry & {
  recommendations: Record<string, number>;
  recent: ReviewerRecentAssignment[];
};

/** One row of the per-reviewer aggregate over `review_assignments`. */
export type ReviewerAggregateRow = {
  reviewerId: string;
  invitations: number;
  accepted: number;
  declined: number;
  completed: number;
  active: number;
  overdue: number;
  avgDaysToRespond: number | null;
  avgDaysToComplete: number | null;
  dueTracked: number;
  onTime: number;
  lastCompletedAt: Date | string | null;
};

type RecentAssignmentRow = {
  assignmentId: string;
  status: string;
  assignedAt: Date;
  respondedAt: Date | null;
  reviewDueAt: Date | null;
  submittedAt: Date | null;
  recommendation: string | null;
  submissionSlug: string | null;
  submissionTitle: string;
  journalSlug: string | null;
  journalTitleEn: string | null;
  journalTitleAr: string | null;
};

const RECENT_LIMIT = 10;

export const EMPTY_REVIEWER_AGGREGATE: Omit<
  ReviewerAggregateRow,
  'reviewerId'
> = {
  invitations: 0,
  accepted: 0,
  declined: 0,
  completed: 0,
  active: 0,
  overdue: 0,
  avgDaysToRespond: null,
  avgDaysToComplete: null,
  dueTracked: 0,
  onTime: 0,
  lastCompletedAt: null,
};

function roundDays(n: number | null): number | null {
  return n == null ? null : Math.round(Number(n) * 10) / 10;
}

function ratio(part: number, whole: number): number | null {
  return whole > 0 ? part / whole : null;
}

function iso(value: Date | string | null): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

export function toReviewerStatsSummary(
  row: Omit<ReviewerAggregateRow, 'reviewerId'>,
): ReviewerStatsSummary {
  return {
    invitations: row.invitations,
    accepted: row.accepted,
    declined: row.declined,
    completed: row.completed,
    acceptanceRate: ratio(row.accepted, row.accepted + row.declined),
    avgDaysToRespond: roundDays(row.avgDaysToRespond),
    avgDaysToComplete: roundDays(row.avgDaysToComplete),
    onTimeRate: ratio(row.onTime, row.dueTracked),
    lastCompletedAt: iso(row.lastCompletedAt),
  };
}

/**
 * Everything an editor needs to choose a reviewer: who is in the pool, how
 * busy and how reliable each one is, and whether this manuscript can go to
 * them at all.
 *
 * Aggregates come from one grouped query over the whole pool. The role-admin
 * list learned the hard way (see `UsersService.listForRoleAdmin`) what a
 * per-user lookup costs once the page has more than a handful of rows.
 */
@Injectable()
export class ReviewerDirectoryService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepo: Repository<User>,
    @InjectRepository(ReviewAssignment)
    private readonly assignmentsRepo: Repository<ReviewAssignment>,
    private readonly rbacService: RbacService,
    private readonly journalMemberships: JournalMembershipService,
    private readonly access: SubmissionAccessService,
  ) {}

  async listForSubmission(
    slug: string,
    user: RequestUser,
  ): Promise<ReviewerDirectoryEntry[]> {
    const { submission, scope } = await this.editableSubmission(slug, user);
    const reviewers = await this.loadReviewerPool(submission.journalId);
    if (reviewers.length === 0) return [];
    return this.buildEntries(submission, reviewers, scope);
  }

  async getReviewerDetail(
    slug: string,
    reviewerId: string,
    user: RequestUser,
  ): Promise<ReviewerDetail> {
    const { submission, scope } = await this.editableSubmission(slug, user);
    // Not restricted to the willing pool: the sidebar opens this for reviewers
    // already assigned, who may have opted out since.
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
      throw new NotFoundException({
        message: 'Reviewer not found',
        code: 'NOT_FOUND',
      });
    }
    const [[entry], recommendations, recent] = await Promise.all([
      this.buildEntries(submission, [reviewer], scope),
      this.loadRecommendations(reviewerId, scope),
      this.loadRecent(reviewerId, scope),
    ]);
    return { ...entry, recommendations, recent };
  }

  private async editableSubmission(slug: string, user: RequestUser) {
    const submission = await this.access.getBySlugOrThrow(slug);
    this.access.assertEditorQueueSubmissionVisible(submission);
    await this.access.assertStaffSubmissionScope(submission, user);
    const journals = await this.access.editorQueueJournalIds(user);
    return {
      submission,
      scope: reviewerHistoryScope(
        submission.journalId,
        user,
        journals.includes(submission.journalId),
      ),
    };
  }

  /** The same pool `GET /users/reviewer-candidates` has always offered. */
  private async loadReviewerPool(journalId: string): Promise<User[]> {
    const memberIds = await this.journalMemberships.listUserIdsForJournal(
      journalId,
      ROLE_SLUGS.REVIEWER,
    );
    if (memberIds.length === 0) return [];
    const permitted = new Set(
      await this.rbacService.listUserIdsWithPermission(
        PERMISSION_SLUGS.REVIEW_SUBMIT,
      ),
    );
    const ids = memberIds.filter((id) => permitted.has(id));
    if (ids.length === 0) return [];
    return this.usersRepo.find({
      where: { id: In(ids), willingToReview: true },
      order: { displayName: 'ASC', email: 'ASC' },
    });
  }

  private async buildEntries(
    submission: Submission,
    reviewers: User[],
    scope: ReviewerHistoryScope,
  ): Promise<ReviewerDirectoryEntry[]> {
    const ids = reviewers.map((r) => r.id);
    const [aggregates, activeLoads, onThisSubmission] = await Promise.all([
      this.loadAggregates(ids, scope),
      this.loadActiveLoads(ids),
      this.loadStatusOnSubmission(
        submission.id,
        ids,
        submission.revisionRound ?? 0,
      ),
    ]);
    const today = utcToday();
    return reviewers.map((r) => {
      const agg = aggregates.get(r.id) ?? EMPTY_REVIEWER_AGGREGATE;
      const activeLoad = activeLoads.get(r.id) ?? 0;
      const availability = reviewerAvailabilityView(r, today);
      const thisStatus = onThisSubmission.get(r.id) ?? null;
      const conflictOfInterest =
        reviewerConflictOfInterest(submission, r) !== null;
      return {
        id: r.id,
        displayName: r.displayName,
        email: r.email,
        affiliation: r.affiliation,
        orcid: r.orcid,
        reviewKeywords: r.reviewKeywords,
        availability,
        capacity: { active: activeLoad, max: r.reviewerMaxActiveReviews },
        stats: toReviewerStatsSummary(agg),
        thisSubmissionStatus: thisStatus,
        conflictOfInterest,
        blockReason: reviewerBlockReason({
          conflictOfInterest,
          // Invited, accepted or completed in the current round. A completed
          // review also blocks: re-inviting is for the next round.
          alreadyAssigned: [
            ...(ACTIVE_REVIEW_STATUSES as readonly string[]),
            'completed',
          ].includes(thisStatus ?? ''),
          available: availability.available,
          activeLoad,
          maxActive: r.reviewerMaxActiveReviews,
        }),
      };
    });
  }

  async loadAggregates(
    reviewerIds: string[],
    scope: ReviewerHistoryScope,
  ): Promise<Map<string, ReviewerAggregateRow>> {
    if (reviewerIds.length === 0) return new Map();
    // Day arithmetic in SQL: EXTRACT(EPOCH …) / 86400 keeps fractional days,
    // so a review returned in 36 hours averages as 1.5, not 1. Each duration
    // is floored at zero: rows written before the timestamptz migrations can
    // carry a submission a few hours "before" its invitation, and one such
    // row would otherwise drag the average negative.
    const rows: ReviewerAggregateRow[] = await this.assignmentsRepo.query(
      `SELECT a.reviewer_id AS "reviewerId",
              COUNT(*)::int AS "invitations",
              COUNT(*) FILTER (WHERE a.status IN ($2, $3))::int AS "accepted",
              COUNT(*) FILTER (WHERE a.status = $4)::int AS "declined",
              COUNT(*) FILTER (WHERE a.status = $3)::int AS "completed",
              COUNT(*) FILTER (WHERE a.status = ANY($5::varchar[]))::int AS "active",
              COUNT(*) FILTER (WHERE a.status = $2 AND a.review_due_at < now())::int AS "overdue",
              (AVG(GREATEST(0, EXTRACT(EPOCH FROM (a.responded_at - a.assigned_at))) / 86400)
                 FILTER (WHERE a.responded_at IS NOT NULL))::float8 AS "avgDaysToRespond",
              (AVG(GREATEST(0, EXTRACT(EPOCH FROM (r.submitted_at - COALESCE(a.responded_at, a.assigned_at)))) / 86400)
                 FILTER (WHERE a.status = $3 AND r.submitted_at IS NOT NULL))::float8 AS "avgDaysToComplete",
              COUNT(*) FILTER (WHERE a.status = $3 AND r.submitted_at IS NOT NULL
                                 AND a.review_due_at IS NOT NULL)::int AS "dueTracked",
              COUNT(*) FILTER (WHERE a.status = $3 AND r.submitted_at IS NOT NULL
                                 AND r.submitted_at <= a.review_due_at)::int AS "onTime",
              MAX(r.submitted_at) AS "lastCompletedAt"
         FROM review_assignments a
         JOIN submissions s ON s.id = a.submission_id
         LEFT JOIN reviews r ON r.assignment_id = a.id
        WHERE a.reviewer_id = ANY($1::uuid[])
          AND ${scope.where(6)}
        GROUP BY a.reviewer_id`,
      [
        reviewerIds,
        AssignmentStatus.ACCEPTED,
        AssignmentStatus.COMPLETED,
        AssignmentStatus.DECLINED,
        ACTIVE_REVIEW_STATUSES,
        ...scope.parameters,
      ],
    );
    return new Map(rows.map((row) => [row.reviewerId, row]));
  }

  private async loadActiveLoads(reviewerIds: string[]) {
    const rows: Array<{ reviewerId: string; active: number }> =
      await this.assignmentsRepo.query(
        `SELECT reviewer_id AS "reviewerId", COUNT(*)::int AS active
           FROM review_assignments
          WHERE reviewer_id = ANY($1::uuid[]) AND status = ANY($2::varchar[])
          GROUP BY reviewer_id`,
        [reviewerIds, ACTIVE_REVIEW_STATUSES],
      );
    return new Map(rows.map((row) => [row.reviewerId, row.active]));
  }

  /** Newest assignment per reviewer on this manuscript, in the current round. */
  private async loadStatusOnSubmission(
    submissionId: string,
    reviewerIds: string[],
    round: number,
  ): Promise<Map<string, string>> {
    if (reviewerIds.length === 0) return new Map();
    const rows = await this.assignmentsRepo.find({
      where: { submissionId, reviewerId: In(reviewerIds), round },
      select: ['reviewerId', 'status', 'assignedAt'],
      order: { assignedAt: 'ASC' },
    });
    // Ascending, so the latest write per reviewer wins.
    return new Map(rows.map((a) => [a.reviewerId, a.status]));
  }

  private async loadRecommendations(
    reviewerId: string,
    scope: ReviewerHistoryScope,
  ): Promise<Record<string, number>> {
    const rows: Array<{ recommendation: string; n: number }> =
      await this.assignmentsRepo.query(
        `SELECT r.recommendation AS "recommendation", COUNT(*)::int AS "n"
           FROM reviews r
           JOIN review_assignments a ON a.id = r.assignment_id
           JOIN submissions s ON s.id = a.submission_id
          WHERE a.reviewer_id = $1
            AND ${scope.where(2)}
          GROUP BY r.recommendation`,
        [reviewerId, ...scope.parameters],
      );
    return Object.fromEntries(rows.map((r) => [r.recommendation, r.n]));
  }

  private async loadRecent(
    reviewerId: string,
    scope: ReviewerHistoryScope,
  ): Promise<ReviewerRecentAssignment[]> {
    const rows = await this.queryRecent(reviewerId, scope);
    return rows.map((row) => ({
      assignmentId: row.assignmentId,
      status: row.status,
      assignedAt: iso(row.assignedAt) ?? '',
      respondedAt: iso(row.respondedAt),
      reviewDueAt: iso(row.reviewDueAt),
      submittedAt: iso(row.submittedAt),
      recommendation: row.recommendation,
      journal: row.journalSlug
        ? {
            slug: row.journalSlug,
            titleEn: row.journalTitleEn ?? '',
            titleAr: row.journalTitleAr ?? '',
          }
        : null,
      submission: { slug: row.submissionSlug, title: row.submissionTitle },
    }));
  }

  private async queryRecent(
    reviewerId: string,
    scope: ReviewerHistoryScope,
  ): Promise<RecentAssignmentRow[]> {
    const rows: RecentAssignmentRow[] = await this.assignmentsRepo.query(
      `SELECT a.id AS "assignmentId",
              a.status AS "status",
              a.assigned_at AS "assignedAt",
              a.responded_at AS "respondedAt",
              a.review_due_at AS "reviewDueAt",
              r.submitted_at AS "submittedAt",
              r.recommendation AS "recommendation",
              s.slug AS "submissionSlug",
              s.title AS "submissionTitle",
              j.slug AS "journalSlug",
              j.title_en AS "journalTitleEn",
              j.title_ar AS "journalTitleAr"
         FROM review_assignments a
         JOIN submissions s ON s.id = a.submission_id
         LEFT JOIN journals j ON j.id = s.journal_id
         LEFT JOIN reviews r ON r.assignment_id = a.id
        WHERE a.reviewer_id = $1
          AND ${scope.where(2)}
        ORDER BY a.assigned_at DESC, a.id DESC
        LIMIT ${RECENT_LIMIT}`,
      [reviewerId, ...scope.parameters],
    );
    return rows;
  }
}
