import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { extname } from 'path';
import { discussionMessageKey } from '@folio/shared/messaging/idempotency';
import { ROUTING_KEY } from '@folio/shared/contracts/email-events';
import { EntityManager, In, Repository } from 'typeorm';
import type { RequestUser } from '../common/types/request-user';
import {
  CopyeditAssignment,
  CopyeditAssignmentStatus,
} from '../entities/copyedit-assignment.entity';
import { DiscussionAttachment } from '../entities/discussion-attachment.entity';
import { DiscussionParticipant } from '../entities/discussion-participant.entity';
import { DiscussionStage } from '../entities/discussion-stage.enum';
import { assertExpectedReviewRound } from './review-round-history';
import { Notification } from '../entities/notification.entity';
import { OutboundEvent } from '../entities/outbound-event.entity';
import {
  AssignmentStatus,
  ReviewAssignment,
} from '../entities/review-assignment.entity';
import { ReviewDiscussionMessage } from '../entities/review-discussion-message.entity';
import { ReviewDiscussion } from '../entities/review-discussion.entity';
import { SubmissionReviewMethod } from '../entities/submission-review-method.enum';
import { SubmissionStatus } from '../entities/submission-status.enum';
import { Submission } from '../entities/submission.entity';
import { User } from '../entities/user.entity';
import { NOTIFICATION_TYPE } from '../notifications/notification-types';
import { NotificationsService } from '../notifications/notifications.service';
import { PERMISSION_SLUGS, ROLE_SLUGS } from '../rbac/permission-slugs';
import { toUserIdentity } from '../users/user-summary';
import {
  discussionStages,
  isDiscussionAudienceAllowed,
  type DiscussionRole,
} from './discussion-policy';
import { SubmissionAccessService } from './submission-access.service';
import {
  bufferHasPdfTrailer,
  isExtensionAllowedForUpload,
  sniffUploadMime,
} from './submission-file-upload.policy';
import { SubmissionRoutingService } from './submission-routing.service';
import { SubmissionEventsService } from './submission-events.service';

const ACTIVE_REVIEW = [AssignmentStatus.ACCEPTED, AssignmentStatus.COMPLETED];
const THREAD_RELATIONS = [
  'participants',
  'participants.user',
  'messages',
  'messages.author',
  'messages.attachments',
];

type DiscussionScope = {
  submission: Submission;
  actor: RequestUser;
  assignment?: ReviewAssignment;
  editor: boolean;
};

type DiscussionEntry = {
  body: string;
  requestId?: string;
  files?: Express.Multer.File[];
};

type DiscussionDraft = DiscussionEntry & {
  expectedRound?: number;
  subject: string;
  participantIds?: string[];
};

type DiscussionContext = Awaited<
  ReturnType<ReviewDiscussionService['context']>
>;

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
    private readonly events: SubmissionEventsService,
  ) {}

  async scope(
    slug: string,
    actor: RequestUser,
    assignmentRoute = false,
  ): Promise<DiscussionScope> {
    const assignment = assignmentRoute
      ? await this.assignmentsRepo.findOne({
          where: { slug },
          relations: ['submission'],
        })
      : null;
    if (assignmentRoute && !assignment?.submission) {
      throw new NotFoundException('Assignment not found');
    }
    const submission =
      assignment?.submission ?? (await this.access.getBySlugOrThrow(slug));
    this.access.assertEditorQueueSubmissionVisible(submission);
    if (assignment && assignment.reviewerId === actor.sub) {
      if (
        submission.authorId === actor.sub ||
        !ACTIVE_REVIEW.includes(assignment.status)
      ) {
        throw new ForbiddenException('Review invitation must be accepted');
      }
      return { submission, actor, assignment, editor: false };
    }
    if (assignment) {
      if (
        !this.access.hasPerm(
          actor,
          PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE,
        ) &&
        !this.access.hasPerm(
          actor,
          PERMISSION_SLUGS.SUBMISSION_VIEW_SECTION_QUEUE,
        )
      ) {
        throw new ForbiddenException('Access denied');
      }
      await this.access.assertStaffSubmissionScope(submission, actor);
      return { submission, actor, assignment, editor: true };
    }
    const editor = await this.access.hasEditorialAccess(submission, actor);
    if (!editor) await this.access.assertCanRead(submission, actor);
    return { submission, actor, editor };
  }

  private async context(
    scope: DiscussionScope,
    stage: DiscussionStage,
    em = this.discussionsRepo.manager,
    round = scope.assignment?.round ?? scope.submission.revisionRound,
  ) {
    const { submission, actor, assignment, editor } = scope;
    const assignees = await this.routing.assigneeIds(submission.id, em);
    const decisionMakers = await this.routing.decisionMakerIds(submission, em);
    const reviewAssignments = await em.getRepository(ReviewAssignment).find({
      where: { submissionId: submission.id },
    });
    const copyeditAssignments = await em
      .getRepository(CopyeditAssignment)
      .find({
        where: { submissionId: submission.id },
      });
    const existingStages = await em
      .getRepository(ReviewDiscussion)
      .createQueryBuilder('discussion')
      .select('discussion.stage', 'stage')
      .distinct(true)
      .where('discussion.submission_id = :submissionId', {
        submissionId: submission.id,
      })
      .getRawMany<{ stage: DiscussionStage }>();
    const staffIds = new Set([...assignees, ...decisionMakers]);
    if (editor) staffIds.add(actor.sub);
    const copyeditorIds = new Set(
      copyeditAssignments.map((row) => row.copyeditorId),
    );
    const roles = new Map<string, DiscussionRole>();
    for (const id of staffIds) roles.set(id, 'editor');
    if (stage === DiscussionStage.COPYEDITING) {
      for (const id of copyeditorIds) {
        if (!roles.has(id)) roles.set(id, 'assistant');
      }
    }
    if (stage === DiscussionStage.PRODUCTION) {
      for (const id of submission.productionParticipantIds ?? []) {
        if (copyeditorIds.has(id) && !roles.has(id)) roles.set(id, 'assistant');
      }
    }
    if (stage === DiscussionStage.REVIEW) {
      for (const row of reviewAssignments) {
        if (row.round === round && ACTIVE_REVIEW.includes(row.status)) {
          roles.set(row.reviewerId, 'reviewer');
        }
      }
    }
    roles.set(submission.authorId, 'author');
    if (editor) roles.set(actor.sub, 'editor');
    if (
      assignment?.reviewerId === actor.sub &&
      !editor &&
      !reviewAssignments.some(
        (row) => row.id === assignment.id && ACTIVE_REVIEW.includes(row.status),
      )
    ) {
      roles.delete(actor.sub);
    }
    const actorRole = roles.get(actor.sub);
    if (
      actorRole === 'assistant' &&
      !this.access.hasPerm(actor, PERMISSION_SLUGS.COPYEDIT_SUBMIT_NOTE)
    )
      roles.delete(actor.sub);
    if (
      actorRole === 'reviewer' &&
      !assignment &&
      !this.access.hasPerm(actor, PERMISSION_SLUGS.ASSIGNMENT_VIEW_OWN)
    ) {
      roles.delete(actor.sub);
    }
    if (actorRole === 'editor' && !editor) roles.delete(actor.sub);
    const stages = discussionStages(
      submission,
      reviewAssignments.length > 0 ||
        existingStages.some((row) => row.stage === DiscussionStage.REVIEW),
      copyeditAssignments.length > 0 ||
        existingStages.some((row) => row.stage === DiscussionStage.COPYEDITING),
    );
    const historicalReviewerIds = new Set(
      reviewAssignments
        .filter((row) => row.round === round)
        .map((row) => row.reviewerId),
    );
    return {
      ...scope,
      stage,
      roles,
      staffIds,
      round,
      stages,
      reviewAssignments,
      copyeditAssignments,
      historicalReviewerIds,
      assignees,
    };
  }

  private assertStage(context: DiscussionContext) {
    if (
      !context.stages.includes(context.stage) ||
      !context.roles.has(context.actor.sub)
    ) {
      throw new NotFoundException('Discussion stage not found');
    }
  }

  private audienceAllowed(
    context: DiscussionContext,
    ids: string[],
    snapshot = context.submission.reviewMethod,
  ) {
    return isDiscussionAudienceAllowed(
      context.stage,
      [context.submission.reviewMethod, snapshot],
      ids.flatMap((id) => {
        const role =
          id === context.submission.authorId
            ? 'author'
            : context.historicalReviewerIds.has(id)
              ? 'reviewer'
              : context.roles.get(id);
        return role ? [role] : [];
      }),
    );
  }

  private threadVisible(context: DiscussionContext, thread: ReviewDiscussion) {
    if (context.editor) return true;
    const ids = thread.participants.map((p) => p.userId);
    return (
      ids.includes(context.actor.sub) &&
      this.audienceAllowed(
        context,
        [
          ...new Set([
            ...ids,
            ...thread.messages.map((message) => message.authorId),
          ]),
        ],
        thread.reviewMethod ?? context.submission.reviewMethod,
      )
    );
  }

  private opening(thread: ReviewDiscussion) {
    return this.sortedMessages(thread)[0];
  }

  private sortedMessages(thread: ReviewDiscussion) {
    return [...thread.messages].sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    );
  }

  private canEdit(context: DiscussionContext, thread: ReviewDiscussion) {
    const first = this.opening(thread);
    return (
      context.editor ||
      (first?.authorId === context.actor.sub &&
        Date.now() - thread.createdAt.getTime() < 60 * 60 * 1000)
    );
  }

  private canDelete(context: DiscussionContext) {
    return (
      context.editor &&
      context.actor.roleSlugs.some(
        (role) =>
          role === ROLE_SLUGS.JOURNAL_MANAGER ||
          role === ROLE_SLUGS.SYSTEM_MANAGER,
      )
    );
  }

  private canDeleteReply(
    context: DiscussionContext,
    message: ReviewDiscussionMessage,
    first?: ReviewDiscussionMessage,
  ) {
    return (
      message.id !== first?.id &&
      (context.editor ||
        context.roles.get(context.actor.sub) === 'assistant' ||
        message.authorId === context.actor.sub)
    );
  }

  private messageJson(
    message: ReviewDiscussionMessage,
    context: DiscussionContext,
    first?: ReviewDiscussionMessage,
  ) {
    return {
      id: message.id,
      discussionId: message.discussionId,
      body: message.body,
      createdAt: message.createdAt,
      authorId: message.authorId,
      author: toUserIdentity(message.author),
      attachments: (message.attachments ?? []).map(({ id, originalName }) => ({
        id,
        originalName,
      })),
      canDelete: this.canDeleteReply(context, message, first),
    };
  }

  private threadJson(context: DiscussionContext, thread: ReviewDiscussion) {
    const first = this.opening(thread);
    const ids = thread.participants.map((p) => p.userId);
    const participants = thread.participants
      .flatMap(({ user }) => (user ? [this.identity(user, context)] : []))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
    return {
      id: thread.id,
      assignmentId: thread.assignmentId,
      subject: thread.subject,
      stage: thread.stage,
      round: thread.round,
      closed: thread.closed,
      createdAt: thread.createdAt,
      participants,
      canReply: true,
      canEdit: this.canEdit(context, thread),
      canClose:
        context.editor || context.roles.get(context.actor.sub) === 'assistant',
      canDelete: this.canDelete(context),
      canLeave: this.canDelete(context) && ids.includes(context.actor.sub),
      messages: this.sortedMessages(thread).map((message) =>
        this.messageJson(message, context, first),
      ),
    };
  }

  async stages(scope: DiscussionScope) {
    const context = await this.context(scope, DiscussionStage.SUBMISSION);
    return context.stages.filter(
      (stage) =>
        scope.editor ||
        scope.submission.authorId === scope.actor.sub ||
        (stage === DiscussionStage.REVIEW &&
          context.reviewAssignments.some(
            (row) =>
              row.reviewerId === scope.actor.sub &&
              ACTIVE_REVIEW.includes(row.status),
          )) ||
        (stage === DiscussionStage.COPYEDITING &&
          context.copyeditAssignments.some(
            (row) => row.copyeditorId === scope.actor.sub,
          )) ||
        (stage === DiscussionStage.PRODUCTION &&
          scope.submission.productionParticipantIds?.includes(scope.actor.sub)),
    );
  }

  async list(scope: DiscussionScope, stage: DiscussionStage) {
    const context = await this.context(scope, stage);
    this.assertStage(context);
    const threads = await this.discussionsRepo.find({
      where: { submissionId: scope.submission.id, stage },
      relations: THREAD_RELATIONS,
      order: { position: 'ASC', createdAt: 'ASC', id: 'ASC' },
    });
    const selected = scope.assignment
      ? threads.filter(
          (thread) =>
            thread.assignmentId === scope.assignment?.id ||
            (!thread.assignmentId &&
              thread.round === scope.assignment?.round &&
              thread.participants.some(
                (p) => p.userId === scope.assignment?.reviewerId,
              )),
        )
      : threads;
    const byRound = new Map([[context.round, Promise.resolve(context)]]);
    const visible = await Promise.all(
      selected.map(async (thread) => {
        const round = thread.round ?? context.round;
        if (!byRound.has(round))
          byRound.set(round, this.context(scope, stage, undefined, round));
        const threadContext = await byRound.get(round)!;
        if (
          !threadContext.roles.has(scope.actor.sub) ||
          !this.threadVisible(threadContext, thread)
        )
          return null;
        return this.threadJson(threadContext, thread);
      }),
    );
    return visible.filter((thread) => thread !== null);
  }

  private identity(
    { id, displayName }: Pick<User, 'id' | 'displayName'>,
    context: DiscussionContext,
  ) {
    return {
      id,
      displayName,
      role: context.roles.get(id),
      isSelf: id === context.actor.sub,
      assignmentReviewer: id === context.assignment?.reviewerId,
    };
  }

  private async identities(ids: string[], context: DiscussionContext) {
    if (ids.length === 0) return [];
    const users = await this.discussionsRepo.manager.getRepository(User).find({
      where: { id: In(ids) },
      select: ['id', 'displayName'],
      order: { displayName: 'ASC' },
    });
    return users.map((user) => this.identity(user, context));
  }

  async candidates(
    scope: DiscussionScope,
    stage: DiscussionStage,
    discussionId?: string,
  ) {
    const details = discussionId
      ? await this.loadThread(scope, discussionId, this.discussionsRepo.manager)
      : null;
    const context = details?.context ?? (await this.context(scope, stage));
    this.assertStage(context);
    if (details && !this.canEdit(context, details.thread)) {
      throw new ForbiddenException('Discussion cannot be edited');
    }
    const historicalIds =
      details?.thread.messages.map((message) => message.authorId) ?? [];
    const snapshot =
      details?.thread.reviewMethod ?? context.submission.reviewMethod;
    const ids = [...context.roles.keys()].filter((id) => {
      if (id === scope.actor.sub) return true;
      if (
        scope.assignment &&
        !details &&
        scope.submission.reviewMethod !== SubmissionReviewMethod.OPEN
      ) {
        return (
          context.roles.get(id) === 'editor' ||
          id === scope.assignment.reviewerId
        );
      }
      return this.audienceAllowed(
        context,
        [...new Set([scope.actor.sub, id, ...historicalIds])],
        snapshot,
      );
    });
    return this.identities(ids, context);
  }

  private validateDraft(draft: DiscussionDraft) {
    if (!draft.subject.trim() || !draft.body.trim()) {
      throw new BadRequestException(
        'Discussion subject and message are required',
      );
    }
  }

  private validateParticipants(
    context: DiscussionContext,
    ids: string[],
    historical?: ReviewDiscussion,
  ) {
    const members = [...new Set(ids)];
    if (members.length < 2 || members.some((id) => !context.roles.has(id))) {
      throw new BadRequestException(
        'Select at least one other eligible participant',
      );
    }
    const audience = [
      ...new Set([
        ...members,
        ...(historical?.messages.map((m) => m.authorId) ?? []),
      ]),
    ];
    if (
      !this.audienceAllowed(
        context,
        audience,
        historical?.reviewMethod ?? context.submission.reviewMethod,
      )
    ) {
      throw new BadRequestException(
        'These participants cannot share an anonymous review discussion',
      );
    }
    if (
      !historical &&
      context.assignment &&
      !members.includes(context.assignment.reviewerId)
    ) {
      throw new BadRequestException(
        'Include the reviewer assigned to this discussion',
      );
    }
    return members;
  }

  private async addEntry(
    em: EntityManager,
    thread: ReviewDiscussion,
    actorId: string,
    entry: DiscussionEntry,
  ) {
    const messages = em.getRepository(ReviewDiscussionMessage);
    const message = messages.create({
      id: entry.requestId,
      discussionId: thread.id,
      authorId: actorId,
      body: entry.body.trim(),
    });
    if (entry.requestId) {
      const inserted = await messages
        .createQueryBuilder()
        .insert()
        .values(message)
        .orIgnore()
        .returning('id')
        .execute();
      if (!inserted.identifiers[0]?.id || !inserted.raw.length) {
        throw new BadRequestException('Request ID is already in use');
      }
    } else {
      await messages.save(message);
    }
    await this.addAttachments(em, message.id, entry.files);
    return message;
  }

  private async addAttachments(
    em: EntityManager,
    messageId: string,
    files?: Express.Multer.File[],
  ) {
    if (!files?.length) return;
    const attachments = em.getRepository(DiscussionAttachment);
    await attachments.save(
      files.map((file) => {
        const latin = Buffer.from(file.originalname, 'latin1').toString('utf8');
        const originalName = (
          latin.includes('\uFFFD') ? file.originalname : latin
        )
          .normalize('NFC')
          .replace(/[\x00-\x1f\x7f]/g, '');
        const ext = extname(originalName);
        if (
          !isExtensionAllowedForUpload(originalName) ||
          !sniffUploadMime(file.buffer, ext, 'supplementary').ok ||
          (ext.toLowerCase() === '.pdf' && !bufferHasPdfTrailer(file.buffer))
        ) {
          throw new BadRequestException('File type not allowed');
        }
        return attachments.create({
          messageId,
          originalName: originalName.slice(0, 255),
          contents: file.buffer,
        });
      }),
    );
  }

  private async notify(
    em: EntityManager,
    context: DiscussionContext,
    thread: ReviewDiscussion,
    messageId: string,
    participantIds: string[],
  ) {
    const { submission, actor, roles, reviewAssignments } = context;
    if (
      !this.audienceAllowed(
        context,
        participantIds,
        thread.reviewMethod ?? submission.reviewMethod,
      )
    )
      return [];
    const pending = await this.notifications.createManyIfAbsent(
      participantIds
        .filter((id) => id !== actor.sub && roles.has(id))
        .map((userId) => {
          const assignment =
            roles.get(userId) === 'reviewer'
              ? reviewAssignments.find(
                  (row) =>
                    row.round === thread.round &&
                    row.reviewerId === userId &&
                    ACTIVE_REVIEW.includes(row.status),
                )
              : undefined;
          const page = assignment?.slug
            ? `/assignments/${encodeURIComponent(assignment.slug)}/review`
            : `/submissions/${encodeURIComponent(submission.slug ?? submission.id)}`;
          const roundParam =
            !assignment &&
            thread.stage === DiscussionStage.REVIEW &&
            thread.round !== null
              ? `&reviewRound=${thread.round + 1}`
              : '';
          return {
            userId,
            type: NOTIFICATION_TYPE.DISCUSSION_MESSAGE,
            params: {},
            href: `${page}?discussionStage=${thread.stage}${roundParam}#discussion-${thread.id}`,
            idempotencyKey: discussionMessageKey(messageId, userId),
          };
        }),
      em,
    );
    await this.events.enqueueDiscussionEmails(messageId, pending, em);
    return pending;
  }

  private emit(pending: Notification[]) {
    if (pending.length) this.notifications.emitCreated(pending);
  }

  async create(
    scope: DiscussionScope,
    stage: DiscussionStage,
    draft: DiscussionDraft,
  ) {
    this.validateDraft(draft);
    const result = await this.discussionsRepo.manager.transaction(
      async (em) => {
        const submission = await em.getRepository(Submission).findOneOrFail({
          where: { id: scope.submission.id },
          lock: { mode: 'pessimistic_write' },
        });
        const context = await this.context({ ...scope, submission }, stage, em);
        this.assertStage(context);
        if (draft.requestId) {
          const existing = await em
            .getRepository(ReviewDiscussionMessage)
            .findOneBy({ id: draft.requestId, authorId: scope.actor.sub });
          if (existing) {
            const { thread, context: savedContext } = await this.loadThread(
              scope,
              existing.discussionId,
              em,
            );
            if (
              thread.stage !== stage ||
              this.opening(thread)?.id !== existing.id
            ) {
              throw new BadRequestException('Request ID is already in use');
            }
            return { row: this.threadJson(savedContext, thread), pending: [] };
          }
        }
        if (stage === DiscussionStage.REVIEW) {
          assertExpectedReviewRound(draft.expectedRound, context.round ?? 0);
        }
        let requested = draft.participantIds ?? [];
        if (!draft.participantIds && scope.assignment) {
          const assignedEditors = context.assignees;
          requested = scope.editor
            ? [scope.assignment.reviewerId]
            : assignedEditors.length
              ? assignedEditors
              : [...context.staffIds];
        }
        const ids = this.validateParticipants(context, [
          scope.actor.sub,
          ...requested,
        ]);
        const threads = em.getRepository(ReviewDiscussion);
        const lastPosition = await threads.maximum('position', {
          submissionId: submission.id,
          stage,
        });
        const thread = await threads.save(
          threads.create({
            assignmentId: scope.assignment?.id ?? null,
            submissionId: submission.id,
            stage,
            round: stage === DiscussionStage.REVIEW ? context.round : null,
            reviewMethod:
              stage === DiscussionStage.REVIEW ? submission.reviewMethod : null,
            subject: draft.subject.trim(),
            position: (lastPosition ?? 0) + 1,
          }),
        );
        await em
          .getRepository(DiscussionParticipant)
          .insert(ids.map((userId) => ({ discussionId: thread.id, userId })));
        const message = await this.addEntry(em, thread, scope.actor.sub, draft);
        const pending = await this.notify(em, context, thread, message.id, ids);
        const saved = await threads.findOneOrFail({
          where: { id: thread.id },
          relations: THREAD_RELATIONS,
        });
        return { row: this.threadJson(context, saved), pending };
      },
    );
    this.emit(result.pending);
    return result.row;
  }

  private async loadThread(
    scope: DiscussionScope,
    id: string,
    em: EntityManager,
    lock = false,
  ) {
    const threads = em.getRepository(ReviewDiscussion);
    const where = { id, submissionId: scope.submission.id };
    if (lock) {
      const existing = await threads.findOne({
        where,
        lock: { mode: 'pessimistic_write' },
      });
      if (!existing) throw new NotFoundException('Discussion not found');
    }
    const thread = await threads.findOne({
      where,
      relations: THREAD_RELATIONS,
    });
    if (
      !thread ||
      (scope.assignment &&
        (thread.stage !== DiscussionStage.REVIEW ||
          thread.round !== scope.assignment.round ||
          (thread.assignmentId
            ? thread.assignmentId !== scope.assignment.id
            : !thread.participants.some(
                (member) => member.userId === scope.assignment?.reviewerId,
              ))))
    ) {
      throw new NotFoundException('Discussion not found');
    }
    const submission = lock
      ? await em
          .getRepository(Submission)
          .findOneByOrFail({ id: scope.submission.id })
      : scope.submission;
    const context = await this.context(
      { ...scope, submission },
      thread.stage,
      em,
      thread.round ?? undefined,
    );
    this.assertStage(context);
    if (!this.threadVisible(context, thread))
      throw new NotFoundException('Discussion not found');
    return { context, thread };
  }

  async get(scope: DiscussionScope, id: string) {
    const { context, thread } = await this.loadThread(
      scope,
      id,
      this.discussionsRepo.manager,
    );
    return this.threadJson(context, thread);
  }

  async reply(scope: DiscussionScope, id: string, entry: DiscussionEntry) {
    if (!entry.body.trim())
      throw new BadRequestException('Message is required');
    const result = await this.discussionsRepo.manager.transaction(
      async (em) => {
        const { context, thread } = await this.loadThread(scope, id, em, true);
        if (entry.requestId) {
          const saved = thread.messages.find(
            (message) =>
              message.id === entry.requestId &&
              message.authorId === scope.actor.sub,
          );
          if (saved)
            return {
              message: this.messageJson(saved, context, this.opening(thread)),
              pending: [],
            };
        }
        const participants = em.getRepository(DiscussionParticipant);
        const ids = [
          ...new Set([
            ...thread.participants.map((p) => p.userId),
            scope.actor.sub,
          ]),
        ];
        if (!thread.participants.some((p) => p.userId === scope.actor.sub)) {
          await participants.insert({
            discussionId: id,
            userId: scope.actor.sub,
          });
        }
        const message = await this.addEntry(em, thread, scope.actor.sub, entry);
        if (
          thread.closed &&
          this.opening(thread)?.authorId !== scope.actor.sub
        ) {
          await em
            .getRepository(ReviewDiscussion)
            .update(id, { closed: false });
        }
        const pending = await this.notify(em, context, thread, message.id, ids);
        const saved = await em
          .getRepository(ReviewDiscussionMessage)
          .findOneOrFail({
            where: { id: message.id },
            relations: ['author', 'attachments'],
          });
        return { message: this.messageJson(saved, context), pending };
      },
    );
    this.emit(result.pending);
    return result.message;
  }

  async edit(scope: DiscussionScope, id: string, draft: DiscussionDraft) {
    this.validateDraft(draft);
    const result = await this.discussionsRepo.manager.transaction(
      async (em) => {
        const { context, thread } = await this.loadThread(scope, id, em, true);
        if (!this.canEdit(context, thread))
          throw new ForbiddenException('Discussion cannot be edited');
        const first = this.opening(thread);
        if (!first) throw new NotFoundException('Opening message not found');
        const threads = em.getRepository(ReviewDiscussion);
        const participants = em.getRepository(DiscussionParticipant);
        const existing = thread.participants.map((p) => p.userId);
        const ids = this.validateParticipants(
          context,
          draft.participantIds ?? existing,
          thread,
        );
        const removed = existing.filter((userId) => !ids.includes(userId));
        const added = ids.filter((userId) => !existing.includes(userId));
        if (removed.length) {
          await participants.delete({ discussionId: id, userId: In(removed) });
          await this.removeNotifications(em, id, removed);
        }
        if (added.length)
          await participants.insert(
            added.map((userId) => ({ discussionId: id, userId })),
          );
        await threads.update(id, { subject: draft.subject.trim() });
        await em
          .getRepository(ReviewDiscussionMessage)
          .update(first.id, { body: draft.body.trim() });
        await this.addAttachments(em, first.id, draft.files);
        const pending = await this.notify(em, context, thread, first.id, added);
        const saved = await threads.findOneOrFail({
          where: { id },
          relations: THREAD_RELATIONS,
        });
        return { row: this.threadJson(context, saved), pending };
      },
    );
    this.emit(result.pending);
    return result.row;
  }

  private async removeNotifications(
    em: EntityManager,
    id: string,
    userIds?: string[],
  ) {
    const query = em
      .getRepository(Notification)
      .createQueryBuilder()
      .delete()
      .where('type = :type AND href LIKE :href', {
        type: NOTIFICATION_TYPE.DISCUSSION_MESSAGE,
        href: `%#discussion-${id}`,
      });
    if (userIds) query.andWhere('user_id IN (:...userIds)', { userIds });
    await query.execute();
    const outbox = em
      .getRepository(OutboundEvent)
      .createQueryBuilder()
      .delete()
      .where(
        "status = 'pending' AND routing_key = :route AND payload ->> 'discussionUrl' LIKE :href",
        {
          route: ROUTING_KEY.discussionMessage,
          href: `%#discussion-${id}`,
        },
      );
    if (userIds)
      outbox.andWhere("payload ->> 'recipientId' IN (:...userIds)", {
        userIds,
      });
    await outbox.execute();
  }

  async setClosed(scope: DiscussionScope, id: string, closed: boolean) {
    await this.discussionsRepo.manager.transaction(async (em) => {
      const { context } = await this.loadThread(scope, id, em, true);
      if (
        !context.editor &&
        context.roles.get(scope.actor.sub) !== 'assistant'
      ) {
        throw new ForbiddenException('Discussion status cannot be changed');
      }
      await em.getRepository(ReviewDiscussion).update(id, { closed });
    });
  }

  async remove(scope: DiscussionScope, id: string, messageId?: string) {
    await this.discussionsRepo.manager.transaction(async (em) => {
      const { context, thread } = await this.loadThread(scope, id, em, true);
      if (messageId) {
        const message = thread.messages.find((row) => row.id === messageId);
        if (!message) throw new NotFoundException('Reply not found');
        if (!this.canDeleteReply(context, message, this.opening(thread))) {
          throw new ForbiddenException('Reply cannot be deleted');
        }
        await em
          .getRepository(ReviewDiscussionMessage)
          .delete({ id: messageId, discussionId: id });
        return;
      }
      if (!this.canDelete(context))
        throw new ForbiddenException('Discussion cannot be deleted');
      await this.removeNotifications(em, id);
      await em.getRepository(ReviewDiscussion).delete(id);
    });
  }

  async leave(scope: DiscussionScope, id: string) {
    await this.discussionsRepo.manager.transaction(async (em) => {
      const { context } = await this.loadThread(scope, id, em, true);
      if (!this.canDelete(context))
        throw new ForbiddenException('Discussion cannot be left');
      await em
        .getRepository(DiscussionParticipant)
        .delete({ discussionId: id, userId: scope.actor.sub });
      await this.removeNotifications(em, id, [scope.actor.sub]);
    });
  }

  async reorder(scope: DiscussionScope, stage: DiscussionStage, ids: string[]) {
    if (!scope.editor || scope.assignment)
      throw new ForbiddenException('Discussions cannot be reordered');
    this.assertStage(await this.context(scope, stage));
    await this.discussionsRepo.manager.transaction(async (em) => {
      await em.getRepository(Submission).findOneOrFail({
        where: { id: scope.submission.id },
        lock: { mode: 'pessimistic_write' },
      });
      const threads = em.getRepository(ReviewDiscussion);
      const rows = await threads.findBy({
        submissionId: scope.submission.id,
        stage,
      });
      if (
        ids.length !== rows.length ||
        new Set(ids).size !== rows.length ||
        rows.some((row) => !ids.includes(row.id))
      ) {
        throw new BadRequestException(
          'Ordering must include all discussions in the stage',
        );
      }
      for (const [position, id] of ids.entries()) {
        await threads.update(id, { position: position + 1 });
      }
    });
  }

  async download(scope: DiscussionScope, id: string, attachmentId: string) {
    const { thread } = await this.loadThread(
      scope,
      id,
      this.discussionsRepo.manager,
    );
    if (
      !thread.messages.some((m) =>
        m.attachments.some((a) => a.id === attachmentId),
      )
    ) {
      throw new NotFoundException('Discussion attachment not found');
    }
    const file = await this.discussionsRepo.manager
      .getRepository(DiscussionAttachment)
      .findOne({
        where: { id: attachmentId },
        select: ['originalName', 'contents'],
      });
    if (!file) throw new NotFoundException('Discussion attachment not found');
    return file;
  }

  async startProduction(scope: DiscussionScope, participantIds: string[]) {
    if (
      !scope.editor ||
      !this.access.hasPerm(scope.actor, PERMISSION_SLUGS.COPYEDIT_PUBLISH)
    ) {
      throw new ForbiddenException();
    }
    return this.discussionsRepo.manager.transaction(async (em) => {
      const submissions = em.getRepository(Submission);
      const submission = await submissions.findOneOrFail({
        where: { id: scope.submission.id },
        lock: { mode: 'pessimistic_write' },
      });
      const context = await this.context(
        { ...scope, submission },
        DiscussionStage.COPYEDITING,
        em,
      );
      if (
        submission.status !== SubmissionStatus.COPYEDITING ||
        !context.copyeditAssignments.length ||
        context.copyeditAssignments.some(
          (row) => row.status !== CopyeditAssignmentStatus.READY_FOR_REVIEW,
        )
      ) {
        throw new BadRequestException(
          'Finish copyediting before starting production',
        );
      }
      const ids = [...new Set(participantIds)];
      if (
        ids.some(
          (id) =>
            !context.copyeditAssignments.some((row) => row.copyeditorId === id),
        )
      ) {
        throw new BadRequestException(
          'Select an assigned production participant',
        );
      }
      if (submission.productionStartedAt)
        return { productionStartedAt: submission.productionStartedAt };
      const productionStartedAt = new Date();
      await submissions.update(submission.id, {
        productionStartedAt,
        productionParticipantIds: ids,
      });
      return { productionStartedAt };
    });
  }

  async listDiscussions(assignmentSlug: string, actor: RequestUser) {
    return this.list(
      await this.scope(assignmentSlug, actor, true),
      DiscussionStage.REVIEW,
    );
  }
}
