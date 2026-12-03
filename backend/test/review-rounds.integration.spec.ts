/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { minimalPdf } from '../src/common/minimal-pdf';
import { JournalMembership } from '../src/entities/journal-membership.entity';
import { JournalSection } from '../src/entities/journal-section.entity';
import { Journal } from '../src/entities/journal.entity';
import { SubmissionArticleType } from '../src/entities/submission-article-type.enum';
import { SubmissionStatus } from '../src/entities/submission-status.enum';
import { Submission } from '../src/entities/submission.entity';
import { User } from '../src/entities/user.entity';
import { OutboxDrainerService } from '../src/messaging/outbox-drainer.service';
import { ROLE_SLUGS } from '../src/rbac/permission-slugs';
import { RbacService } from '../src/rbac/rbac.service';
import { configureNestTestApp } from './configure-nest-test-app';

const enabled =
  process.env.REVIEW_ROUNDS_INTEGRATION === '1' &&
  /^folio_review_rounds_test/.test(process.env.DB_DATABASE ?? '');

type Account = { id: string; token: string };
type FileRef = { id: string; originalName: string };

(enabled ? describe : describe.skip)(
  'Review rounds over HTTP and PostgreSQL',
  () => {
    let app: INestApplication<App>;
    let db: DataSource;
    let uploadDir: string;
    const previousUploadDir = process.env.UPLOAD_DIR;

    beforeAll(async () => {
      uploadDir = mkdtempSync(join(tmpdir(), 'folio-review-rounds-'));
      process.env.UPLOAD_DIR = uploadDir;
      const fixture = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(OutboxDrainerService)
        .useValue({})
        .compile();
      app = fixture.createNestApplication();
      configureNestTestApp(app);
      await app.init();
      db = app.get(DataSource);
    });

    afterAll(async () => {
      await app?.close();
      if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
      else process.env.UPLOAD_DIR = previousUploadDir;
      if (uploadDir) rmSync(uploadDir, { recursive: true, force: true });
    });

    async function account(label: string, role: string): Promise<Account> {
      const users = db.getRepository(User);
      const user = await users.save(
        users.create({
          displayName: label,
          email: `${label}-${randomUUID()}@example.test`,
          emailVerifiedAt: new Date(),
          reviewerAvailable: true,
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

    it('keeps decisions, feedback, and retained files with their rounds and rejects stale or cross-round writes', async () => {
      const author = await account('author', ROLE_SLUGS.AUTHOR);
      const editor = await account('editor', ROLE_SLUGS.EDITOR);
      const outsider = await account('outside-editor', ROLE_SLUGS.EDITOR);
      const reviewer = await account('reviewer', ROLE_SLUGS.REVIEWER);
      const secondReviewer = await account(
        'late-reviewer',
        ROLE_SLUGS.REVIEWER,
      );
      const journals = db.getRepository(Journal);
      const journal = await journals.save(
        journals.create({
          slug: `rounds-${randomUUID().slice(0, 12)}`,
          titleAr: 'مجلة الاختبار',
          titleEn: 'Review rounds journal',
        }),
      );
      const sections = db.getRepository(JournalSection);
      const section = await sections.save(
        sections.create({
          journalId: journal.id,
          nameAr: 'قسم التحكيم',
          nameEn: 'Review section',
        }),
      );
      const memberships = db.getRepository(JournalMembership);
      await memberships.save(
        memberships.create([
          {
            journalId: journal.id,
            userId: editor.id,
            roleSlug: ROLE_SLUGS.EDITOR,
          },
          {
            journalId: journal.id,
            userId: reviewer.id,
            roleSlug: ROLE_SLUGS.REVIEWER,
          },
          {
            journalId: journal.id,
            userId: secondReviewer.id,
            roleSlug: ROLE_SLUGS.REVIEWER,
          },
        ]),
      );

      const submissions = db.getRepository(Submission);
      const submission = await submissions.save(
        submissions.create({
          slug: `rounds-${randomUUID()}`,
          authorId: author.id,
          journalId: journal.id,
          sectionId: section.id,
          title: 'Review rounds paper',
          titleAr: 'بحث الاختبار',
          abstract: 'An English abstract for the review rounds test.',
          abstractAr: 'ملخص عربي لبحث الاختبار.',
          articleType: SubmissionArticleType.ORIGINAL_RESEARCH,
          status: SubmissionStatus.DRAFT,
          keywords: 'peer review, versioning, workflow',
          keywordsAr: 'تحكيم, إصدار, سير العمل',
          contributors: [
            {
              fullName: 'Test Author',
              affiliation: 'Test University',
              isCorresponding: true,
            },
          ],
          originalityConfirmed: true,
          fundingStatement: 'No external funding',
          conflictOfInterestStatement: 'None declared',
          ethicalApprovalReference: 'N/A',
          aiUsageStatement: 'None declared',
        }),
      );
      const base = `/api/v1/submissions/${submission.slug}`;
      const http = () => request(app.getHttpServer());
      const upload = (kind: string, name: string) =>
        http()
          .post(`${base}/files`)
          .auth(author.token, { type: 'bearer' })
          .query({ kind })
          .attach('file', minimalPdf(name), {
            filename: name,
            contentType: 'application/pdf',
          })
          .expect(201);
      const submit = (authorResponseToReviewers?: string) =>
        http()
          .post(`${base}/submit`)
          .auth(author.token, { type: 'bearer' })
          .send({ presentUploadedManuscript: true, authorResponseToReviewers })
          .expect((response) => {
            expect({
              status: response.status,
              body: response.body,
            }).toMatchObject({ status: 200 });
          });
      const decide = (
        expectedRound: number,
        status: SubmissionStatus,
        options = {},
      ) =>
        http()
          .patch(`${base}/status`)
          .auth(editor.token, { type: 'bearer' })
          .send({ expectedRound, status, ...options });
      const invite = async (round: number, account: Account) => {
        const { body } = await http()
          .post(`${base}/assignments`)
          .auth(editor.token, { type: 'bearer' })
          .send({ reviewerId: account.id, expectedRound: round })
          .expect(201);
        return `/api/v1/assignments/${body.slug as string}`;
      };
      const detail = (path: string, account: Account) =>
        http().get(path).auth(account.token, { type: 'bearer' }).expect(200);
      const review = (
        path: string,
        account: Account,
        commentsForAuthor: string,
      ) =>
        http()
          .post(`${path}/reviews`)
          .auth(account.token, { type: 'bearer' })
          .send({
            recommendation: 'minor_revisions',
            commentsForAuthor,
            commentsToEditorOnly: 'Confidential assessment',
          })
          .expect(201);
      const packageFiles = async (
        path: string,
        account: Account,
      ): Promise<FileRef[]> => {
        const { body } = await detail(path, account);
        return body.submission.files as FileRef[];
      };
      const uploadReviewFile = (path: string, account: Account, name: string) =>
        http()
          .post(`${path}/files`)
          .auth(account.token, { type: 'bearer' })
          .attach('file', minimalPdf(name), {
            filename: name,
            contentType: 'application/pdf',
          })
          .expect(201);

      await upload('cover_letter', 'Cover.pdf');
      await upload('title_page', 'Title.pdf');
      const { body: original } = await upload(
        'manuscript',
        'First manuscript.pdf',
      );
      await submit();
      const first = await invite(0, reviewer);
      const late = await invite(0, secondReviewer);
      await http()
        .post(`${first}/accept`)
        .auth(reviewer.token, { type: 'bearer' })
        .expect(200);
      await http()
        .post(`${late}/accept`)
        .auth(secondReviewer.token, { type: 'bearer' })
        .expect(200);
      const [firstFile] = await packageFiles(first, reviewer);
      const { body: firstAttachment } = await uploadReviewFile(
        first,
        reviewer,
        'Reviewer private name.pdf',
      );
      const { body: lateAttachment } = await uploadReviewFile(
        late,
        secondReviewer,
        'Other private name.pdf',
      );
      const { body: firstReview } = await review(
        first,
        reviewer,
        'First-round feedback',
      );
      await decide(0, SubmissionStatus.REVISIONS_REQUESTED, {
        messageForAuthor: 'Please revise the first manuscript.',
        revisionSeverity: 'major',
        releaseReviewIds: [firstReview.id],
        releaseReviewFileIds: [firstAttachment.id],
      }).expect(200);

      await http()
        .delete(`${base}/files/${original.id as string}`)
        .auth(author.token, { type: 'bearer' })
        .expect(200);
      await upload('manuscript', 'Second manuscript.pdf');
      await submit('Response to first decision');
      await decide(0, SubmissionStatus.ACCEPTED).expect(409);
      await http()
        .post(`${base}/assignments`)
        .auth(editor.token, { type: 'bearer' })
        .send({ reviewerId: reviewer.id, expectedRound: 0 })
        .expect(409);
      const second = await invite(1, reviewer);
      await decide(1, SubmissionStatus.UNDER_REVIEW).expect(200);
      await http()
        .post(`${second}/accept`)
        .auth(reviewer.token, { type: 'bearer' })
        .expect(200);

      expect(await packageFiles(first, reviewer)).toEqual([
        expect.objectContaining({ originalName: 'First manuscript.pdf' }),
      ]);
      const [secondFile] = await packageFiles(second, reviewer);
      expect(secondFile.originalName).toEqual('Second manuscript.pdf');
      const retained = await http()
        .get(`${base}/files/${firstFile.id}`)
        .query({ reviewAssignment: first.split('/').at(-1) })
        .auth(reviewer.token, { type: 'bearer' })
        .expect(200);
      expect(retained.body).toEqual(minimalPdf('First manuscript.pdf'));
      await http()
        .get(`${base}/files/${secondFile.id}`)
        .query({ reviewAssignment: first.split('/').at(-1) })
        .auth(reviewer.token, { type: 'bearer' })
        .expect(403);
      await http()
        .get(`${base}/files/${secondFile.id}`)
        .auth(secondReviewer.token, { type: 'bearer' })
        .expect(403);
      await http()
        .get(base)
        .auth(outsider.token, { type: 'bearer' })
        .expect(403);

      const { body: lateReview } = await review(
        late,
        secondReviewer,
        'Late first-round feedback',
      );
      const { body: secondReview } = await review(
        second,
        reviewer,
        'Second-round feedback',
      );
      await decide(1, SubmissionStatus.ACCEPTED, {
        releaseReviewIds: [lateReview.id],
      }).expect(400);
      await decide(1, SubmissionStatus.ACCEPTED, {
        releaseReviewFileIds: [lateAttachment.id],
      }).expect(400);
      const competing = await Promise.all([
        decide(1, SubmissionStatus.ACCEPTED, {
          expectedStatus: SubmissionStatus.UNDER_REVIEW,
          releaseReviewIds: [secondReview.id],
        }),
        decide(1, SubmissionStatus.ACCEPTED, {
          expectedStatus: SubmissionStatus.UNDER_REVIEW,
          releaseReviewIds: [secondReview.id],
        }),
      ]);
      expect(
        competing.filter((response) => response.status === 200),
      ).toHaveLength(1);
      expect(
        competing.filter((response) => response.status === 409),
      ).toHaveLength(1);

      const { body: authorView } = await detail(base, author);
      expect(authorView.reviewRoundHistory).toEqual([
        expect.objectContaining({
          round: 0,
          decision: expect.objectContaining({
            kind: 'revisions_requested',
            revisionSeverity: 'major',
          }),
        }),
        expect.objectContaining({
          round: 1,
          authorResponse: 'Response to first decision',
          decision: expect.objectContaining({ kind: 'accepted' }),
        }),
      ]);
      const feedbackFiles = (
        authorView.files as (FileRef & { kind: string; round: number })[]
      ).filter((file) => file.kind === 'review_response');
      expect(feedbackFiles).toEqual([
        expect.objectContaining({
          id: firstAttachment.id,
          round: 0,
          originalName: expect.stringMatching(/^Reviewer \d+ /),
        }),
      ]);
      const { body: comments } = await detail(`${base}/reviews`, author);
      expect(comments).toEqual([
        {
          id: firstReview.id,
          round: 0,
          commentsForAuthor: 'First-round feedback',
          submittedAt: expect.any(String),
        },
        {
          id: secondReview.id,
          round: 1,
          commentsForAuthor: 'Second-round feedback',
          submittedAt: expect.any(String),
        },
      ]);
    });
  },
);
