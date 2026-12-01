import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import {
  ReviewAssignment,
  AssignmentStatus,
} from '../entities/review-assignment.entity';
import { ReviewDiscussion } from '../entities/review-discussion.entity';
import { ReviewDiscussionMessage } from '../entities/review-discussion-message.entity';
import { PERMISSION_SLUGS } from '../rbac/permission-slugs';
import { SubmissionAccessService } from './submission-access.service';
import { SubmissionRoutingService } from './submission-routing.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NOTIFICATION_TYPE } from '../notifications/notification-types';
import { reviewDiscussionToJson } from './assignment-response.mapper';
import type { RequestUser } from '../common/types/request-user';

@Injectable()
export class ReviewDiscussionService {
  constructor(
    @InjectRepository(ReviewAssignment)
    private readonly assignmentsRepo: Repository<ReviewAssignment>,
    @InjectRepository(ReviewDiscussion)
    private readonly discussionsRepo: Repository<ReviewDiscussion>,
    private readonly access: SubmissionAccessService,
    private readonly routing: SubmissionRoutingService,
    private readonly notifications: NotificationsService,
  ) {}

  private async loadAssignmentForActor(
    assignmentSlug: string,
    actor: RequestUser,
  ): Promise<ReviewAssignment> {
    const assignment = await this.assignmentsRepo.findOne({
      where: { slug: assignmentSlug },
      relations: ['submission'],
    });
    if (!assignment) {
      throw new NotFoundException({
        message: 'Assignment not found',
        code: 'NOT_FOUND',
      });
    }
    const hasQueuePermission =
      this.access.hasPerm(
        actor,
        PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE,
      ) ||
      this.access.hasPerm(
        actor,
        PERMISSION_SLUGS.SUBMISSION_VIEW_SECTION_QUEUE,
      );
    const isOwnerReviewer = assignment.reviewerId === actor.sub;
    if (isOwnerReviewer) {
      if (
        !hasQueuePermission &&
        assignment.status !== AssignmentStatus.ACCEPTED &&
        assignment.status !== AssignmentStatus.COMPLETED
      ) {
        throw new BadRequestException({
          message: 'Accept the review invitation before starting a discussion',
          code: 'VALIDATION_ERROR',
        });
      }
      return assignment;
    }
    if (!assignment.submission) {
      throw new NotFoundException({
        message: 'Submission not found',
        code: 'NOT_FOUND',
      });
    }
    if (!hasQueuePermission) {
      throw new ForbiddenException({
        message: 'Access denied',
        code: 'FORBIDDEN',
      });
    }
    await this.access.assertStaffSubmissionScope(assignment.submission, actor);
    return assignment;
  }

  async listDiscussions(
    assignmentSlug: string,
    actor: RequestUser,
  ): Promise<Array<Record<string, unknown>>> {
    const assignment = await this.loadAssignmentForActor(assignmentSlug, actor);
    const rows = await this.discussionsRepo.find({
      where: { assignmentId: assignment.id },
      relations: ['messages', 'messages.author'],
      order: { createdAt: 'ASC' },
    });
    // `messages.author` is a `User`; reviewers get identity only, never the row.
    return rows.map(reviewDiscussionToJson);
  }

  private async notifyDiscussionMessage(
    em: EntityManager,
    assignment: ReviewAssignment,
    actorId: string,
    messageId: string,
  ) {
    const submission = assignment.submission;
    if (!assignment.slug || !submission?.slug) return [];
    if (
      assignment.status !== AssignmentStatus.ACCEPTED &&
      assignment.status !== AssignmentStatus.COMPLETED
    )
      return [];

    const fromReviewer = assignment.reviewerId === actorId;
    let recipients = fromReviewer
      ? await this.routing.assigneeIds(submission.id, em)
      : [assignment.reviewerId];
    if (fromReviewer && recipients.length === 0) {
      recipients = await this.routing.decisionMakerIds(submission, em);
    }
    return this.notifications.createManyIfAbsent(
      [...new Set(recipients)]
        .filter((id) => id !== actorId)
        .map((userId) => ({
          userId,
          type: NOTIFICATION_TYPE.REVIEW_DISCUSSION_MESSAGE,
          params: { submissionTitle: submission.title },
          href: fromReviewer
            ? `/submissions/${submission.slug}`
            : `/assignments/${assignment.slug}/review#discussions-heading`,
          idempotencyKey: `review_discussion_message:${messageId}:${userId}`,
        })),
      em,
    );
  }

  async createDiscussion(
    assignmentSlug: string,
    actor: RequestUser,
    subject: string,
    body: string,
  ): Promise<Record<string, unknown>> {
    const assignment = await this.loadAssignmentForActor(assignmentSlug, actor);
    const trimSubject = (subject ?? '').trim();
    const trimBody = (body ?? '').trim();
    if (!trimBody) {
      throw new BadRequestException({
        message: 'Discussion body is required',
        code: 'VALIDATION_ERROR',
      });
    }

    const { created, pending } = await this.discussionsRepo.manager.transaction(
      async (em) => {
        const discussions = em.getRepository(ReviewDiscussion);
        const messages = em.getRepository(ReviewDiscussionMessage);
        const discussion = await discussions.save(
          discussions.create({
            assignmentId: assignment.id,
            subject: trimSubject,
          }),
        );
        const message = await messages.save(
          messages.create({
            discussionId: discussion.id,
            authorId: actor.sub,
            body: trimBody,
          }),
        );
        const pending = await this.notifyDiscussionMessage(
          em,
          assignment,
          actor.sub,
          message.id,
        );
        const created = await discussions.findOneOrFail({
          where: { id: discussion.id },
          relations: ['messages', 'messages.author'],
        });
        return { created, pending };
      },
    );
    if (pending.length) this.notifications.emitCreated(pending);
    return reviewDiscussionToJson(created);
  }

  async addMessage(
    assignmentSlug: string,
    discussionId: string,
    actor: RequestUser,
    body: string,
  ): Promise<Record<string, unknown>> {
    const assignment = await this.loadAssignmentForActor(assignmentSlug, actor);
    const trimBody = (body ?? '').trim();
    if (!trimBody) {
      throw new BadRequestException({
        message: 'Message body is required',
        code: 'VALIDATION_ERROR',
      });
    }
    const { saved, pending } = await this.discussionsRepo.manager.transaction(
      async (em) => {
        const discussion = await em.getRepository(ReviewDiscussion).findOne({
          where: { id: discussionId, assignmentId: assignment.id },
        });
        if (!discussion) {
          throw new NotFoundException({
            message: 'Discussion not found',
            code: 'NOT_FOUND',
          });
        }
        const messages = em.getRepository(ReviewDiscussionMessage);
        const saved = await messages.save(
          messages.create({
            discussionId: discussion.id,
            authorId: actor.sub,
            body: trimBody,
          }),
        );
        const pending = await this.notifyDiscussionMessage(
          em,
          assignment,
          actor.sub,
          saved.id,
        );
        return { saved, pending };
      },
    );
    if (pending.length) this.notifications.emitCreated(pending);
    return {
      id: saved.id,
      discussionId: saved.discussionId,
      authorId: saved.authorId,
      body: saved.body,
      createdAt: saved.createdAt,
    };
  }
}
