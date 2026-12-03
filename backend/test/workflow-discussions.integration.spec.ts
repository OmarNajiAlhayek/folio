import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { minimalPdf } from '../src/common/minimal-pdf';
import { WorkflowDiscussions1784900000000 } from '../src/db/migrations/1784900000000-WorkflowDiscussions';
import {
  CopyeditAssignment,
  CopyeditAssignmentStatus,
} from '../src/entities/copyedit-assignment.entity';
import { JournalMembership } from '../src/entities/journal-membership.entity';
import { Journal } from '../src/entities/journal.entity';
import { OutboundEvent } from '../src/entities/outbound-event.entity';
import {
  AssignmentStatus,
  ReviewAssignment,
} from '../src/entities/review-assignment.entity';
import { ReviewDiscussionMessage } from '../src/entities/review-discussion-message.entity';
import { SubmissionReviewMethod } from '../src/entities/submission-review-method.enum';
import { SubmissionStatus } from '../src/entities/submission-status.enum';
import { Submission } from '../src/entities/submission.entity';
import { User } from '../src/entities/user.entity';
import { ROLE_SLUGS } from '../src/rbac/permission-slugs';
import { RbacService } from '../src/rbac/rbac.service';
import { assertNoDiscussionsBeforeReset } from '../src/seed/protect-discussions';
import { configureNestTestApp } from './configure-nest-test-app';

const dbName = process.env.DB_DATABASE ?? '';
const enabled =
  process.env.WORKFLOW_DISCUSSIONS_INTEGRATION === '1' &&
  /^folio_workflow_discussions_/.test(dbName);

type Participant = { id: string; token: string };
type Thread = {
  id: string;
  subject: string;
  messages: { id: string; body: string; attachments: { id: string }[] }[];
};

(enabled ? describe : describe.skip)(
  'Workflow discussion HTTP routes on PostgreSQL',
  () => {
    let app: INestApplication<App>;
    let data: DataSource;
    let editor: Participant;
    let outsideEditor: Participant;
    let author: Participant;
    let reviewer: Participant;
    let otherReviewer: Participant;
    let copyeditor: Participant;
    let submission: Submission;
    let assignment: ReviewAssignment;
    let otherAssignment: ReviewAssignment;
    const suffix = randomUUID().slice(0, 8);

    const path = () => `/api/v1/submissions/${submission.slug}/discussions`;
    const reviewPath = () =>
      `/api/v1/assignments/${assignment.slug}/discussions`;
    const browser = () => request(app.getHttpServer());

    async function account(
      label: string,
      role: string,
      discussionEmailsEnabled = true,
    ): Promise<Participant> {
      const users = data.getRepository(User);
      const user = await users.save(
        users.create({
          displayName: label,
          email: `${label}-${suffix}@example.test`,
          emailVerifiedAt: new Date(),
          discussionEmailsEnabled,
        }),
      );
      const rbac = app.get(RbacService);
      await rbac.assignRoles(user.id, [role]);
      const access = await rbac.getEffectiveForUser(user.id);
      const token = app.get(JwtService).sign({
        ...access,
        sub: user.id,
        email: user.email,
        jti: randomUUID(),
      });
      return { id: user.id, token };
    }

    beforeAll(async () => {
      const fixture = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = fixture.createNestApplication();
      configureNestTestApp(app);
      await app.init();
      data = app.get(DataSource);
      const journals = data.getRepository(Journal);
      const [journal, otherJournal] = await journals.save([
        journals.create({
          slug: `discussions-${suffix}`,
          titleEn: 'Discussions',
          titleAr: 'المناقشات',
        }),
        journals.create({
          slug: `discussions-other-${suffix}`,
          titleEn: 'Other journal',
          titleAr: 'مجلة أخرى',
        }),
      ]);
      editor = await account('editor', ROLE_SLUGS.EDITOR);
      outsideEditor = await account('outside-editor', ROLE_SLUGS.EDITOR);
      author = await account('author', ROLE_SLUGS.AUTHOR, false);
      reviewer = await account('reviewer', ROLE_SLUGS.REVIEWER);
      otherReviewer = await account('other-reviewer', ROLE_SLUGS.REVIEWER);
      copyeditor = await account('copyeditor', ROLE_SLUGS.COPYEDITOR);
      const memberships = data.getRepository(JournalMembership);
      await memberships.save([
        memberships.create({
          userId: editor.id,
          journalId: journal.id,
          roleSlug: ROLE_SLUGS.EDITOR,
        }),
        memberships.create({
          userId: outsideEditor.id,
          journalId: otherJournal.id,
          roleSlug: ROLE_SLUGS.EDITOR,
        }),
        memberships.create({
          userId: copyeditor.id,
          journalId: journal.id,
          roleSlug: ROLE_SLUGS.COPYEDITOR,
        }),
      ]);
      const submissions = data.getRepository(Submission);
      submission = await submissions.save(
        submissions.create({
          authorId: author.id,
          journalId: journal.id,
          slug: `discussion-paper-${suffix}`,
          title: 'Paper for discussion',
          abstract: 'Abstract',
          status: SubmissionStatus.UNDER_REVIEW,
          reviewMethod: SubmissionReviewMethod.DOUBLE_ANONYMOUS,
        }),
      );
      const assignments = data.getRepository(ReviewAssignment);
      [assignment, otherAssignment] = await assignments.save([
        assignments.create({
          submissionId: submission.id,
          reviewerId: reviewer.id,
          round: 0,
          slug: `discussion-review-${suffix}`,
          status: AssignmentStatus.ACCEPTED,
        }),
        assignments.create({
          submissionId: submission.id,
          reviewerId: otherReviewer.id,
          round: 0,
          slug: `other-discussion-review-${suffix}`,
          status: AssignmentStatus.ACCEPTED,
        }),
      ]);
    });

    afterAll(async () => {
      await app?.close();
    });

    it('creates independent threads, scopes review participants and protects attachment downloads', async () => {
      await browser()
        .post(reviewPath())
        .auth(reviewer.token, { type: 'bearer' })
        .send({ subject: ' ', body: 'Missing title' })
        .expect(400);
      const requestId = randomUUID();
      const response = await browser()
        .post(reviewPath())
        .auth(reviewer.token, { type: 'bearer' })
        .field('subject', 'Methods')
        .field('body', 'See my attachment.')
        .field('participantIds', JSON.stringify([editor.id]))
        .field('requestId', requestId)
        .attach('files', minimalPdf('Methods'), 'method.pdf')
        .expect(201);
      const thread = response.body as Thread;
      expect(thread.messages[0].attachments).toHaveLength(1);
      await expect(
        data.transaction((manager) =>
          assertNoDiscussionsBeforeReset(manager, [submission.id]),
        ),
      ).rejects.toThrow('Reset would delete sent discussions');
      await expect(
        data.transaction((manager) => assertNoDiscussionsBeforeReset(manager)),
      ).rejects.toThrow('Reset would delete sent discussions');
      const retry = await browser()
        .post(reviewPath())
        .auth(reviewer.token, { type: 'bearer' })
        .send({
          subject: 'Methods',
          body: 'See my attachment.',
          participantIds: [editor.id],
          requestId,
        })
        .expect(201);
      expect((retry.body as Thread).id).toBe(thread.id);
      const second = await browser()
        .post(reviewPath())
        .auth(editor.token, { type: 'bearer' })
        .send({
          subject: 'Tables',
          body: 'A separate discussion.',
          participantIds: [reviewer.id],
        })
        .expect(201);
      await browser()
        .patch(`${reviewPath()}/${thread.id}`)
        .auth(editor.token, { type: 'bearer' })
        .send({
          subject: 'Updated methods',
          body: 'Opening message corrected.',
          participantIds: [editor.id, reviewer.id],
        })
        .expect(404);
      await browser()
        .patch(`${reviewPath()}/${thread.id}/status`)
        .auth(editor.token, { type: 'bearer' })
        .send({ closed: true })
        .expect(204);
      for (const [viewer, replyReopensDiscussion] of [
        [reviewer, false],
        [editor, true],
      ] as const) {
        await browser()
          .get(`${reviewPath()}/${thread.id}`)
          .auth(viewer.token, { type: 'bearer' })
          .expect(200)
          .expect((res) =>
            expect(res.body).toMatchObject({
              closed: true,
              replyReopensDiscussion,
            }),
          );
      }
      await browser()
        .post(`${reviewPath()}/${thread.id}/messages`)
        .auth(reviewer.token, { type: 'bearer' })
        .send({ body: 'Still closed.' })
        .expect(201);
      await browser()
        .get(`${reviewPath()}/${thread.id}`)
        .auth(reviewer.token, { type: 'bearer' })
        .expect(200)
        .expect((res) => expect(res.body).toMatchObject({ closed: true }));
      const reply = await browser()
        .post(`${reviewPath()}/${thread.id}/messages`)
        .auth(editor.token, { type: 'bearer' })
        .send({ body: 'Editor reply.', requestId: randomUUID() })
        .expect(201);
      const replyId = (reply.body as Thread['messages'][number]).id;
      const manager = await account(
        'system-manager',
        ROLE_SLUGS.SYSTEM_MANAGER,
      );
      for (const base of [path(), reviewPath()]) {
        await browser()
          .delete(`${base}/${thread.id}`)
          .auth(manager.token, { type: 'bearer' })
          .expect(404);
        await browser()
          .patch(`${base}/${thread.id}/messages/${replyId}`)
          .auth(editor.token, { type: 'bearer' })
          .send({ body: 'Changed reply' })
          .expect(404);
        await browser()
          .delete(`${base}/${thread.id}/messages/${replyId}`)
          .auth(editor.token, { type: 'bearer' })
          .expect(404);
      }
      await browser()
        .get(`${reviewPath()}/${thread.id}`)
        .auth(reviewer.token, { type: 'bearer' })
        .expect(200)
        .expect((res) =>
          expect(res.body as Thread).toMatchObject({
            subject: 'Methods',
            closed: false,
            messages: [
              thread.messages[0],
              { body: 'Still closed.' },
              { id: replyId, body: 'Editor reply.' },
            ],
          }),
        );
      await browser()
        .get(`${reviewPath()}/${(second.body as Thread).id}`)
        .auth(reviewer.token, { type: 'bearer' })
        .expect(200)
        .expect((res) => expect((res.body as Thread).messages).toHaveLength(1));
      const attachment = thread.messages[0].attachments[0].id;
      await browser()
        .get(`${reviewPath()}/${thread.id}/attachments/${attachment}`)
        .auth(editor.token, { type: 'bearer' })
        .expect('Content-Disposition', /method\.pdf/)
        .expect(200);
      await browser()
        .get(`${path()}/${thread.id}/attachments/${attachment}`)
        .auth(author.token, { type: 'bearer' })
        .expect(404);
      await browser()
        .get(`${path()}/${thread.id}`)
        .auth(outsideEditor.token, { type: 'bearer' })
        .expect(403);
      await browser()
        .get(
          `/api/v1/assignments/${otherAssignment.slug}/discussions/${thread.id}`,
        )
        .auth(otherReviewer.token, { type: 'bearer' })
        .expect(404);
      await browser()
        .post(path())
        .auth(editor.token, { type: 'bearer' })
        .send({
          stage: 'review',
          subject: 'Mixed participants',
          body: 'Disallowed',
          participantIds: [author.id, reviewer.id],
        })
        .expect(400);
      const email = await data
        .getRepository(OutboundEvent)
        .createQueryBuilder('event')
        .where(
          "event.routing_key = 'discussion.message' AND event.payload ->> 'messageId' = :id",
          { id: requestId },
        )
        .getOneOrFail();
      expect(email.payload).toMatchObject({
        recipientId: editor.id,
        messageId: thread.messages[0].id,
      });
      expect(email.payload).not.toHaveProperty('subject');
    });

    it('supports author discussions in all four stages and email opt-out', async () => {
      for (const stage of ['submission', 'review']) {
        await browser()
          .post(path())
          .auth(author.token, { type: 'bearer' })
          .send({
            stage,
            subject: stage,
            body: 'Author question.',
            participantIds: [editor.id],
          })
          .expect(201);
      }
      const copyedits = data.getRepository(CopyeditAssignment);
      await copyedits.save(
        copyedits.create({
          submissionId: submission.id,
          copyeditorId: copyeditor.id,
          status: CopyeditAssignmentStatus.READY_FOR_REVIEW,
        }),
      );
      await data
        .getRepository(Submission)
        .update(submission.id, { status: SubmissionStatus.COPYEDITING });
      await browser()
        .post(path())
        .auth(author.token, { type: 'bearer' })
        .send({
          stage: 'copyediting',
          subject: 'Copyedit',
          body: 'Please check spelling.',
          participantIds: [copyeditor.id],
        })
        .expect(201);
      await browser()
        .post(`/api/v1/submissions/${submission.slug}/production`)
        .auth(editor.token, { type: 'bearer' })
        .send({ participantIds: [copyeditor.id] })
        .expect(201);
      await browser()
        .get(`${path()}/stages`)
        .auth(author.token, { type: 'bearer' })
        .expect(200, ['submission', 'review', 'copyediting', 'production']);
      const sent = await browser()
        .post(path())
        .auth(copyeditor.token, { type: 'bearer' })
        .send({
          stage: 'production',
          subject: 'Proofs',
          body: 'Check the title.',
          participantIds: [author.id, editor.id],
        })
        .expect(201);
      const thread = sent.body as Thread;
      await browser()
        .post(`${path()}/${thread.id}/messages`)
        .auth(author.token, { type: 'bearer' })
        .send({ body: 'Title approved.' })
        .expect(201);
      const optedOut = await data
        .getRepository(OutboundEvent)
        .createQueryBuilder('event')
        .where(
          "event.routing_key = 'discussion.message' AND event.payload ->> 'recipientId' = :id",
          { id: author.id },
        )
        .getCount();
      expect(optedOut).toBe(0);
      await browser()
        .patch(`${path()}/${thread.id}`)
        .auth(editor.token, { type: 'bearer' })
        .send({
          subject: 'Proof approved',
          body: 'Title checked.',
          participantIds: [editor.id, copyeditor.id],
        })
        .expect(404);
      await browser()
        .get(`${path()}/${thread.id}`)
        .auth(author.token, { type: 'bearer' })
        .expect(200);
      const count = await data
        .getRepository(ReviewDiscussionMessage)
        .countBy({ discussionId: thread.id });
      expect(count).toBe(2);
    });

    it('keeps the existing record ids, empty titles, messages and round on migration', async () => {
      const runner = data.createQueryRunner();
      await runner.startTransaction();
      try {
        const schema = `discussion_migration_${suffix}`;
        await runner.query(`CREATE SCHEMA "${schema}"`);
        await runner.query(`SET LOCAL search_path TO "${schema}"`);
        await runner.query(`
        CREATE TABLE users (id uuid PRIMARY KEY);
        CREATE TABLE submissions (id uuid PRIMARY KEY, review_method varchar(32));
        CREATE TABLE review_assignments (id uuid PRIMARY KEY, submission_id uuid, reviewer_id uuid, round integer);
        CREATE TABLE review_discussions (id uuid PRIMARY KEY, assignment_id uuid NOT NULL, subject text);
        CREATE TABLE review_discussion_messages (id uuid PRIMARY KEY, discussion_id uuid, author_id uuid, body text);
        CREATE TABLE notifications (user_id uuid, type varchar(64), idempotency_key varchar(256));
      `);
        const [
          editorId,
          reviewerId,
          paperId,
          assignmentId,
          discussionId,
          messageId,
          notifiedId,
        ] = Array.from({ length: 7 }, () => randomUUID());
        await runner.query('INSERT INTO users VALUES ($1), ($2), ($3)', [
          editorId,
          reviewerId,
          notifiedId,
        ]);
        await runner.query(
          "INSERT INTO submissions VALUES ($1, 'double_anonymous')",
          [paperId],
        );
        await runner.query(
          'INSERT INTO review_assignments VALUES ($1, $2, $3, 2)',
          [assignmentId, paperId, reviewerId],
        );
        await runner.query(
          "INSERT INTO review_discussions VALUES ($1, $2, '')",
          [discussionId, assignmentId],
        );
        await runner.query(
          "INSERT INTO review_discussion_messages VALUES ($1, $2, $3, 'Original message')",
          [messageId, discussionId, editorId],
        );
        await runner.query(
          "INSERT INTO notifications VALUES ($1, 'review_discussion_message', $2)",
          [notifiedId, `review_discussion_message:${messageId}:${notifiedId}`],
        );
        await new WorkflowDiscussions1784900000000().up(runner);
        const migrated = (await runner.query(
          'SELECT * FROM review_discussions WHERE id = $1',
          [discussionId],
        )) as unknown[];
        expect(migrated).toEqual([
          expect.objectContaining({
            id: discussionId,
            subject: '',
            submission_id: paperId,
            stage: 'review',
            round: 2,
          }),
        ]);
        const message = (await runner.query(
          'SELECT * FROM review_discussion_messages WHERE id = $1',
          [messageId],
        )) as unknown[];
        expect(message).toEqual([
          expect.objectContaining({ id: messageId, body: 'Original message' }),
        ]);
        const members = (await runner.query(
          'SELECT user_id FROM discussion_participants WHERE discussion_id = $1',
          [discussionId],
        )) as unknown[];
        expect(members).toEqual(
          expect.arrayContaining([
            { user_id: editorId },
            { user_id: reviewerId },
            { user_id: notifiedId },
          ]),
        );
        expect(members).toHaveLength(3);
      } finally {
        await runner.rollbackTransaction();
        await runner.release();
      }
    });

    it('allows open review participation and protects the opening message immediately', async () => {
      const submissions = data.getRepository(Submission);
      await submissions.update(submission.id, {
        reviewMethod: SubmissionReviewMethod.OPEN,
      });
      const candidates = await browser()
        .get(`${path()}/candidates?stage=review`)
        .auth(author.token, { type: 'bearer' })
        .expect(200);
      expect(candidates.body).toContainEqual(
        expect.objectContaining({ id: reviewer.id }),
      );
      expect(
        (
          candidates.body as Array<{ incompatibleParticipantIds?: string[] }>
        ).every((candidate) => !candidate.incompatibleParticipantIds?.length),
      ).toBe(true);
      const response = await browser()
        .post(path())
        .auth(author.token, { type: 'bearer' })
        .send({
          stage: 'review',
          subject: 'Open review',
          body: 'A question for the reviewer.',
          participantIds: [editor.id, reviewer.id],
        })
        .expect(201);
      const thread = response.body as Thread;
      await browser()
        .get(`${reviewPath()}/${thread.id}`)
        .auth(reviewer.token, { type: 'bearer' })
        .expect(200);
      const draft = {
        subject: 'Updated open review',
        body: 'Updated question.',
        participantIds: [editor.id, reviewer.id, author.id],
      };
      await browser()
        .patch(`${path()}/${thread.id}`)
        .auth(author.token, { type: 'bearer' })
        .send(draft)
        .expect(404);
      await browser()
        .get(`${path()}/${thread.id}`)
        .auth(author.token, { type: 'bearer' })
        .expect(200)
        .expect((res) =>
          expect(res.body as Thread).toMatchObject({
            subject: 'Open review',
            messages: [{ body: 'A question for the reviewer.' }],
          }),
        );
      await submissions.update(submission.id, {
        reviewMethod: SubmissionReviewMethod.ANONYMOUS,
      });
      await browser()
        .get(`${path()}/${thread.id}`)
        .auth(author.token, { type: 'bearer' })
        .expect(404);
      await browser()
        .post(path())
        .auth(editor.token, { type: 'bearer' })
        .send({
          stage: 'review',
          subject: 'Anonymous review',
          body: 'Disallowed',
          participantIds: [author.id, reviewer.id],
        })
        .expect(400);
    });

    it('describes anonymous recipient conflicts and allows only current-round creation', async () => {
      const asEditor = { type: 'bearer' } as const;
      const candidates = await browser()
        .get(`${path()}/candidates?stage=review`)
        .auth(editor.token, asEditor)
        .expect(200);
      expect(candidates.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: author.id,
            incompatibleParticipantIds: expect.arrayContaining([
              reviewer.id,
              otherReviewer.id,
            ]) as unknown as string[],
          }),
          expect.objectContaining({
            id: reviewer.id,
            incompatibleParticipantIds: expect.arrayContaining([
              author.id,
              otherReviewer.id,
            ]) as unknown as string[],
          }),
        ]),
      );

      const draft = {
        subject: 'Question in round one',
        body: 'Please clarify the methodology.',
        requestId: randomUUID(),
        participantIds: [reviewer.id],
      };
      const created = await browser()
        .post(reviewPath())
        .auth(editor.token, asEditor)
        .send(draft)
        .expect(201);
      const threadId = (created.body as Thread).id;
      const assignmentPath = `/api/v1/assignments/${assignment.slug}`;
      await browser()
        .get(assignmentPath)
        .auth(reviewer.token, asEditor)
        .expect(200)
        .expect((res) =>
          expect(res.body).toMatchObject({ discussionCanCreate: true }),
        );

      const submissions = data.getRepository(Submission);
      await submissions.update(submission.id, { revisionRound: 1 });
      try {
        await browser()
          .get(assignmentPath)
          .auth(reviewer.token, asEditor)
          .expect(200)
          .expect((res) =>
            expect(res.body).toMatchObject({ discussionCanCreate: false }),
          );
        await browser()
          .post(reviewPath())
          .auth(editor.token, asEditor)
          .send(draft)
          .expect(201)
          .expect((res) => expect(res.body).toMatchObject({ id: threadId }));
        await browser()
          .post(reviewPath())
          .auth(editor.token, asEditor)
          .send({ ...draft, requestId: randomUUID() })
          .expect(409);
        await browser()
          .post(path())
          .auth(editor.token, asEditor)
          .send({
            ...draft,
            stage: 'review',
            expectedRound: '0',
            requestId: randomUUID(),
          })
          .expect(409);
        await browser()
          .post(`${reviewPath()}/${threadId}/messages`)
          .auth(reviewer.token, asEditor)
          .send({ body: 'Answer in the previous round.' })
          .expect(201);
        await browser()
          .post(path())
          .auth(editor.token, asEditor)
          .send({
            ...draft,
            stage: 'review',
            expectedRound: '1',
            participantIds: [author.id],
            requestId: randomUUID(),
          })
          .expect(201)
          .expect((res) => expect(res.body).toMatchObject({ round: 1 }));
      } finally {
        await submissions.update(submission.id, { revisionRound: 0 });
      }
    });
  },
);
