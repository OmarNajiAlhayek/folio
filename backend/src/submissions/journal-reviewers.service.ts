import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { RequestUser } from '../common/types/request-user';
import { Journal } from '../entities/journal.entity';
import {
  AssignmentStatus,
  ReviewAssignment,
} from '../entities/review-assignment.entity';
import { User } from '../entities/user.entity';
import { JournalMembershipService } from '../journals/journal-membership.service';
import { ROLE_SLUGS } from '../rbac/permission-slugs';
import { isReviewerAvailable, utcToday } from './reviewer-availability';
import {
  EMPTY_REVIEWER_AGGREGATE,
  ReviewerDirectoryService,
  toReviewerStatsSummary,
  type ReviewerAggregateRow,
} from './reviewer-directory.service';
import { reviewerHistoryScope } from './reviewer-history-scope';
import { SubmissionAccessService } from './submission-access.service';

const PAGE_SIZE = 25;

type ReviewerRow = Pick<
  User,
  | 'id'
  | 'displayName'
  | 'email'
  | 'affiliation'
  | 'willingToReview'
  | 'reviewerAvailable'
  | 'reviewerUnavailableUntil'
> & { currentMember: boolean };

type AssignmentRow = {
  assignmentId: string;
  submissionSlug: string | null;
  submissionTitle: string;
  round: number;
  status: AssignmentStatus;
  assignedAt: Date;
  respondedAt: Date | null;
  responseDueAt: Date | null;
  reviewDueAt: Date | null;
  submittedAt: Date | null;
  overdue: boolean;
};

const REVIEWER_COLUMNS = `u.id, u.display_name AS "displayName", u.email, u.affiliation,
    u.willing_to_review AS "willingToReview", u.reviewer_available AS "reviewerAvailable",
    u.reviewer_unavailable_until::text AS "reviewerUnavailableUntil",
    u.id = ANY($1::uuid[]) AS "currentMember"`;

function reviewerSummary(
  row: ReviewerRow,
  aggregates: Map<string, ReviewerAggregateRow>,
) {
  const aggregate = aggregates.get(row.id) ?? EMPTY_REVIEWER_AGGREGATE;
  return {
    id: row.id,
    displayName: row.displayName,
    email: row.email,
    affiliation: row.affiliation,
    currentMember: row.currentMember,
    willingToReview: row.willingToReview,
    available: isReviewerAvailable(row, utcToday()),
    stats: {
      ...toReviewerStatsSummary(aggregate),
      active: aggregate.active,
      overdue: aggregate.overdue,
    },
  };
}

@Injectable()
export class JournalReviewersService {
  constructor(
    @InjectRepository(Journal)
    private readonly journals: Repository<Journal>,
    @InjectRepository(ReviewAssignment)
    private readonly assignments: Repository<ReviewAssignment>,
    private readonly memberships: JournalMembershipService,
    private readonly access: SubmissionAccessService,
    private readonly directory: ReviewerDirectoryService,
  ) {}

  async listJournals(user: RequestUser) {
    const ids = await this.access.editorQueueJournalIds(user);
    if (!ids.length) return [];
    return this.journals.find({
      where: { id: In(ids) },
      select: { slug: true, titleEn: true, titleAr: true },
      order: { sortOrder: 'ASC', slug: 'ASC' },
    });
  }

  async listReviewers(slug: string, user: RequestUser, page = 1, search = '') {
    const { memberIds, scope } = await this.journalScope(slug, user);
    const from = `FROM users u
       WHERE (u.id = ANY($1::uuid[]) OR EXISTS (
         SELECT 1 FROM review_assignments a
         JOIN submissions s ON s.id = a.submission_id
         WHERE a.reviewer_id = u.id AND ${scope.where(2)}
       ))
       AND (strpos(lower(u.display_name), lower($5)) > 0
         OR strpos(lower(u.email), lower($5)) > 0)`;
    const parameters = [memberIds, ...scope.parameters, search.trim()];
    const [reviewers, [{ total }]] = await Promise.all([
      this.assignments.query<ReviewerRow[]>(
        `SELECT ${REVIEWER_COLUMNS} ${from}
           ORDER BY lower(u.display_name), lower(u.email), u.id
           LIMIT $6 OFFSET $7`,
        [...parameters, PAGE_SIZE, (page - 1) * PAGE_SIZE],
      ),
      this.assignments.query<Array<{ total: number }>>(
        `SELECT COUNT(*)::int AS total ${from}`,
        parameters,
      ),
    ]);
    const aggregates = await this.directory.loadAggregates(
      reviewers.map(({ id }) => id),
      scope,
    );
    return {
      items: reviewers.map((reviewer) => reviewerSummary(reviewer, aggregates)),
      total,
      page,
      pageSize: PAGE_SIZE,
    };
  }

  async getReviewer(
    slug: string,
    reviewerId: string,
    user: RequestUser,
    page = 1,
  ) {
    const { memberIds, scope } = await this.journalScope(slug, user);
    const parameters = [reviewerId, ...scope.parameters];
    const [reviewer] = await this.assignments.query<ReviewerRow[]>(
      `SELECT ${REVIEWER_COLUMNS} FROM users u WHERE u.id = $2`,
      [memberIds, reviewerId],
    );
    if (!reviewer) this.reviewerNotFound();

    const aggregates = await this.directory.loadAggregates([reviewerId], scope);
    const total = aggregates.get(reviewerId)?.invitations ?? 0;
    if (!reviewer.currentMember && total === 0) this.reviewerNotFound();

    const assignments = await this.assignments.query<AssignmentRow[]>(
      `SELECT a.id AS "assignmentId", s.slug AS "submissionSlug", s.title AS "submissionTitle",
              a.round, a.status, a.assigned_at AS "assignedAt", a.responded_at AS "respondedAt",
              a.response_due_at AS "responseDueAt", a.review_due_at AS "reviewDueAt",
              r.submitted_at AS "submittedAt",
              (a.status = 'accepted' AND COALESCE(a.review_due_at < now(), false)) AS overdue
         FROM review_assignments a
         JOIN submissions s ON s.id = a.submission_id
         LEFT JOIN reviews r ON r.assignment_id = a.id
         WHERE a.reviewer_id = $1 AND ${scope.where(2)}
         ORDER BY a.assigned_at DESC, a.id DESC
         LIMIT $5 OFFSET $6`,
      [...parameters, PAGE_SIZE, (page - 1) * PAGE_SIZE],
    );
    return {
      reviewer: reviewerSummary(reviewer, aggregates),
      history: { items: assignments, total, page, pageSize: PAGE_SIZE },
    };
  }

  private async journalScope(slug: string, user: RequestUser) {
    const journal = await this.journals.findOneBy({ slug });
    if (!journal) {
      throw new NotFoundException({
        message: 'Journal not found',
        code: 'NOT_FOUND',
      });
    }
    const ids = await this.access.editorQueueJournalIds(user);
    if (!ids.includes(journal.id)) {
      throw new ForbiddenException({
        message: 'This journal is outside your journal scope',
        code: 'JOURNAL_OUT_OF_SCOPE',
      });
    }
    return {
      memberIds: await this.memberships.listUserIdsForJournal(
        journal.id,
        ROLE_SLUGS.REVIEWER,
      ),
      scope: reviewerHistoryScope(journal.id, user, true),
    };
  }

  private reviewerNotFound(): never {
    throw new NotFoundException({
      message: 'Reviewer not found',
      code: 'NOT_FOUND',
    });
  }
}
