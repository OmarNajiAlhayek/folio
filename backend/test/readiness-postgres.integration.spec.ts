/**
 * Opt-in PostgreSQL integration regressions for journal-manager handovers,
 * handover history, role-invitation reauthorization, and explicit
 * publication PDF approval + SHA-256 verification.
 *
 * Run against an isolated PostgreSQL database (never production or working data):
 *
 *   cd backend
 *   $env:READINESS_PG_INTEGRATION='1'
 *   $env:DB_PORT='55439'; $env:DB_PASSWORD='isolated-demo-check'; $env:DB_DATABASE='folio_demo_test'
 *   npm run test:readiness-pg
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  INestApplication,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { hashPassword } from '../src/auth/password-hash.util';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, Repository } from 'typeorm';
import { AuditLogService } from '../src/audit/audit-log.service';
import { AppModule } from '../src/app.module';
import { minimalPdf } from '../src/common/minimal-pdf';
import type { RequestUser } from '../src/common/types/request-user';
import {
  CopyeditAssignment,
  CopyeditAssignmentStatus,
} from '../src/entities/copyedit-assignment.entity';
import { JournalIssueStatus } from '../src/entities/journal-issue-status.enum';
import { JournalIssue } from '../src/entities/journal-issue.entity';
import { JournalMembership } from '../src/entities/journal-membership.entity';
import { JournalSection } from '../src/entities/journal-section.entity';
import { Journal } from '../src/entities/journal.entity';
import { RoleInvitation } from '../src/entities/role-invitation.entity';
import { UserRoleHistory } from '../src/entities/user-role-history.entity';
import { SectionEditorAssignment } from '../src/entities/section-editor-assignment.entity';
import { SubmissionFileStage } from '../src/entities/submission-file-stage.enum';
import { SubmissionFile } from '../src/entities/submission-file.entity';
import { SubmissionStatus } from '../src/entities/submission-status.enum';
import { Submission } from '../src/entities/submission.entity';
import { RbacService } from '../src/rbac/rbac.service';
import { PERMISSION_SLUGS, ROLE_SLUGS } from '../src/rbac/permission-slugs';
import { CopyeditWorkflowService } from '../src/submissions/copyedit-workflow.service';
import { SubmissionFileService } from '../src/submissions/submission-file.service';
import { UsersService } from '../src/users/users.service';
import { configureNestTestApp } from './configure-nest-test-app';

const ENABLED = process.env.READINESS_PG_INTEGRATION === '1';

type HandoverRow = {
  id: string;
  journal_id: string;
  actor_id: string;
  previous_manager_id: string | null;
  new_manager_id: string;
};

type ApprovalRow = {
  id: string;
  submission_id: string;
  file_id: string;
  approved_by: string;
  sha256: string;
};

type RoleHistoryPage = {
  items: { id: string }[];
  nextCursor: string | null;
};

(ENABLED ? describe : describe.skip)(
  'Readiness PostgreSQL regressions (integration)',
  () => {
    let app: INestApplication<App>;
    let dataSource: DataSource;
    let usersService: UsersService;
    let rbacService: RbacService;
    let auditLogService: AuditLogService;
    let copyeditWorkflow: CopyeditWorkflowService;
    let submissionFileService: SubmissionFileService;
    let journalsRepo: Repository<Journal>;
    let sectionsRepo: Repository<JournalSection>;
    let membershipsRepo: Repository<JournalMembership>;
    let roleInvRepo: Repository<RoleInvitation>;
    let issuesRepo: Repository<JournalIssue>;
    let submissionsRepo: Repository<Submission>;
    let filesRepo: Repository<SubmissionFile>;
    let copyeditRepo: Repository<CopyeditAssignment>;
    let sectionAssignmentsRepo: Repository<SectionEditorAssignment>;
    let uploadDir: string;
    let previousUploadDir: string | undefined;
    let previousMathjax: string | undefined;
    const suffix = randomUUID().slice(0, 8);

    beforeAll(async () => {
      previousUploadDir = process.env.UPLOAD_DIR;
      previousMathjax = process.env.EQUATION_RENDER_MATHJAX_ONLY;
      uploadDir = mkdtempSync(join(tmpdir(), 'folio-readiness-pg-'));
      process.env.UPLOAD_DIR = uploadDir;
      process.env.EQUATION_RENDER_MATHJAX_ONLY = '1';

      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();

      app = moduleFixture.createNestApplication();
      app.use(cookieParser());
      configureNestTestApp(app);
      await app.init();

      dataSource = app.get(DataSource);
      usersService = app.get(UsersService);
      rbacService = app.get(RbacService);
      auditLogService = app.get(AuditLogService);
      copyeditWorkflow = app.get(CopyeditWorkflowService);
      submissionFileService = app.get(SubmissionFileService);
      journalsRepo = app.get(getRepositoryToken(Journal));
      sectionsRepo = app.get(getRepositoryToken(JournalSection));
      membershipsRepo = app.get(getRepositoryToken(JournalMembership));
      roleInvRepo = app.get(getRepositoryToken(RoleInvitation));
      issuesRepo = app.get(getRepositoryToken(JournalIssue));
      submissionsRepo = app.get(getRepositoryToken(Submission));
      filesRepo = app.get(getRepositoryToken(SubmissionFile));
      copyeditRepo = app.get(getRepositoryToken(CopyeditAssignment));
      sectionAssignmentsRepo = app.get(
        getRepositoryToken(SectionEditorAssignment),
      );
    }, 120_000);

    afterAll(async () => {
      await app?.close();
      if (previousUploadDir === undefined) {
        delete process.env.UPLOAD_DIR;
      } else {
        process.env.UPLOAD_DIR = previousUploadDir;
      }
      if (previousMathjax === undefined) {
        delete process.env.EQUATION_RENDER_MATHJAX_ONLY;
      } else {
        process.env.EQUATION_RENDER_MATHJAX_ONLY = previousMathjax;
      }
      if (uploadDir) {
        rmSync(uploadDir, { recursive: true, force: true });
      }
    });

    it('generates UUIDv7 keys for ORM and direct SQL inserts', async () => {
      const journal = await journalsRepo.save(
        journalsRepo.create({
          slug: `uuid-${suffix}`,
          titleAr: 'اختبار المعرّف',
          titleEn: 'UUID test',
        }),
      );
      expect(journal.id.split('-')[2][0]).toBe('7');
      const rows = await dataSource.query<Array<{ version: number }>>(
        `INSERT INTO corpus_documents (source_kind, source_ref)
         VALUES ('back_catalog', $1)
         RETURNING uuid_extract_version(id) AS version`,
        [`uuid-test-${suffix}`],
      );
      expect(rows).toEqual([{ version: 7 }]);
    });

    async function createUserWithRoles(
      label: string,
      roleSlugs: string[],
    ): Promise<{ id: string; email: string; profileSlug: string }> {
      const passwordHash = await hashPassword('RegTestPass1!');
      const user = await usersService.create({
        email: `pg-${label}-${suffix}-${randomUUID().slice(0, 6)}@test.local`,
        passwordHash,
        displayName: `PG ${label}`,
        willingToReview: false,
      });
      await rbacService.assignRoles(user.id, roleSlugs);
      return { id: user.id, email: user.email, profileSlug: user.profileSlug };
    }

    it('serves committed role and appointment history by profile slug to system managers', async () => {
      const sys = await createUserWithRoles('history-sys', [
        ROLE_SLUGS.SYSTEM_MANAGER,
      ]);
      const manager = await createUserWithRoles('history-manager', [
        ROLE_SLUGS.JOURNAL_MANAGER,
      ]);
      const target = await createUserWithRoles('history-target', [
        ROLE_SLUGS.AUTHOR,
      ]);
      const path = `/api/v1/users/${encodeURIComponent(target.profileSlug)}/role-history`;
      const browser = request.agent(app.getHttpServer());
      await browser
        .post('/api/v1/auth/login')
        .send({ email: sys.email, password: 'RegTestPass1!' })
        .expect(200);
      for (const viewer of [manager, target]) {
        const restricted = request.agent(app.getHttpServer());
        await restricted
          .post('/api/v1/auth/login')
          .send({ email: viewer.email, password: 'RegTestPass1!' })
          .expect(200);
        await restricted.get(path).expect(403);
      }
      await browser.get(`/api/v1/users/${target.id}/role-history`).expect(404);
      await browser.get(path).query({ cursor: 'invalid' }).expect(400);

      const journal = await journalsRepo.save(
        journalsRepo.create({
          slug: `history-${suffix}`,
          titleEn: 'History test',
          titleAr: 'History test',
          isActive: true,
        }),
      );
      await Promise.all([
        usersService.changeRolesForUser(
          target.id,
          { add: [ROLE_SLUGS.REVIEWER] },
          sys.id,
        ),
        usersService.changeRolesForUser(
          target.id,
          { add: [ROLE_SLUGS.COPYEDITOR] },
          sys.id,
        ),
      ]);
      await usersService.setReviewerJournals(target.id, [journal.slug], sys.id);
      await usersService.setReviewerJournals(target.id, [journal.slug], sys.id);
      await usersService.changeRolesForUser(
        target.id,
        { remove: [ROLE_SLUGS.REVIEWER] },
        sys.id,
      );
      await expect(
        dataSource.transaction(async (em) => {
          await em.query('DELETE FROM user_roles WHERE user_id = $1', [
            target.id,
          ]);
          throw new Error('test rollback');
        }),
      ).rejects.toThrow('test rollback');

      const history = (await browser.get(path).expect(200))
        .body as RoleHistoryPage;
      expect(history.nextCursor).toBeNull();
      expect(history.items).toHaveLength(6);
      expect(history.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'role_granted',
            roleSlug: ROLE_SLUGS.AUTHOR,
            source: 'system',
          }),
          expect.objectContaining({
            action: 'role_granted',
            roleSlug: ROLE_SLUGS.COPYEDITOR,
            actorId: sys.id,
          }),
          expect.objectContaining({
            action: 'role_granted',
            roleSlug: ROLE_SLUGS.REVIEWER,
            actorId: sys.id,
          }),
          expect.objectContaining({
            action: 'role_revoked',
            roleSlug: ROLE_SLUGS.REVIEWER,
            actorId: sys.id,
          }),
          expect.objectContaining({
            action: 'journal_assigned',
            journalSlug: journal.slug,
            actorId: sys.id,
          }),
          expect.objectContaining({
            action: 'journal_unassigned',
            journalSlug: journal.slug,
            actorId: sys.id,
          }),
        ]),
      );
      expect(
        (await rbacService.getEffectiveForUser(target.id)).roleSlugs,
      ).toContain(ROLE_SLUGS.COPYEDITOR);

      // One INSERT makes these timestamps identical and forces the cursor to use the event ID.
      await dataSource.query(
        `INSERT INTO user_role_history (user_id, action, role_slug, source)
         SELECT $1, 'role_granted', 'reviewer', 'system' FROM generate_series(1, 26)`,
        [target.id],
      );
      const first = (await browser.get(path).expect(200))
        .body as RoleHistoryPage;
      const second = (
        await browser.get(path).query({ cursor: first.nextCursor }).expect(200)
      ).body as RoleHistoryPage;
      const ids = [...first.items, ...second.items].map(({ id }) => id);
      expect(first.items).toHaveLength(25);
      expect(second.nextCursor).toBeNull();
      expect(new Set(ids).size).toBe(32);
    });

    it('enforces PostgreSQL handover invariants, idempotency, staff release, and recorded history', async () => {
      const sys = await createUserWithRoles('sys', [
        ROLE_SLUGS.AUTHOR,
        ROLE_SLUGS.SYSTEM_MANAGER,
      ]);
      const jm1 = await createUserWithRoles('jm1', [
        ROLE_SLUGS.AUTHOR,
        ROLE_SLUGS.JOURNAL_MANAGER,
      ]);
      const candidate = await createUserWithRoles('cand', [ROLE_SLUGS.AUTHOR]);
      const author = await createUserWithRoles('auth-ho', [ROLE_SLUGS.AUTHOR]);

      const j1 = await journalsRepo.save(
        journalsRepo.create({
          slug: `pgj1-${suffix}`,
          titleAr: `مجلة ١ ${suffix}`,
          titleEn: `Journal 1 ${suffix}`,
          isActive: true,
        }),
      );
      const j2 = await journalsRepo.save(
        journalsRepo.create({
          slug: `pgj2-${suffix}`,
          titleAr: `مجلة ٢ ${suffix}`,
          titleEn: `Journal 2 ${suffix}`,
          isActive: true,
        }),
      );

      await membershipsRepo.save([
        membershipsRepo.create({
          userId: jm1.id,
          journalId: j1.id,
          roleSlug: ROLE_SLUGS.JOURNAL_MANAGER,
        }),
        membershipsRepo.create({
          userId: jm1.id,
          journalId: j2.id,
          roleSlug: ROLE_SLUGS.JOURNAL_MANAGER,
        }),
      ]);

      const section = await sectionsRepo.save(
        sectionsRepo.create({
          journalId: j1.id,
          nameAr: `قسم ${suffix}`,
          nameEn: `Section ${suffix}`,
          isActive: true,
        }),
      );

      const openSub = await submissionsRepo.save(
        submissionsRepo.create({
          authorId: author.id,
          journalId: j1.id,
          sectionId: section.id,
          slug: `pg-ho-sub-${suffix}`,
          title: `Handover paper ${suffix}`,
          abstract: 'Testing handover staff release.',
          status: SubmissionStatus.SUBMITTED,
        }),
      );
      await sectionAssignmentsRepo.save(
        sectionAssignmentsRepo.create({
          submissionId: openSub.id,
          sectionEditorId: jm1.id,
          assignedById: jm1.id,
          canRecordDecision: true,
        }),
      );

      // 1. Self-management denial
      await expect(
        usersService.setJournalManagerJournals(sys.id, [j1.slug], sys.id),
      ).rejects.toMatchObject({
        response: { code: 'SELF_ADMINISTRATION_FORBIDDEN' },
      });

      // 2. Journal manager cannot initiate manager handovers
      await expect(
        usersService.setJournalManagerJournals(candidate.id, [j1.slug], jm1.id),
      ).rejects.toBeInstanceOf(ForbiddenException);

      // 3. Successor must accept the journal_manager invitation first
      await expect(
        usersService.setJournalManagerJournals(candidate.id, [j1.slug], sys.id),
      ).rejects.toBeInstanceOf(ConflictException);

      const invite = await usersService.createRoleInvitation(
        sys.id,
        candidate.id,
        ROLE_SLUGS.JOURNAL_MANAGER,
        j1.slug,
      );

      // Concurrent accept/accept yields one success and one rejection
      const [acceptA, acceptB] = await Promise.allSettled([
        usersService.acceptRoleInvitation(candidate.id, invite.id),
        usersService.acceptRoleInvitation(candidate.id, invite.id),
      ]);
      const fulfilledCount = [acceptA, acceptB].filter(
        (r) => r.status === 'fulfilled',
      ).length;
      const rejectedCount = [acceptA, acceptB].filter(
        (r) => r.status === 'rejected',
      ).length;
      expect(fulfilledCount).toBe(1);
      expect(rejectedCount).toBe(1);

      // Occupied journal_manager seat is NOT displaced when the candidate accepts consent
      const j1BeforeHandover = await membershipsRepo.findOneBy({
        journalId: j1.id,
        roleSlug: ROLE_SLUGS.JOURNAL_MANAGER,
      });
      expect(j1BeforeHandover?.userId).toBe(jm1.id);
      const historyRepo = dataSource.getRepository(UserRoleHistory);
      expect(
        await historyRepo.findBy({
          userId: candidate.id,
          source: 'invitation',
        }),
      ).toEqual([
        expect.objectContaining({
          action: 'role_granted',
          actorId: candidate.id,
        }),
      ]);

      // 4. Vacancy prevention: dropping j2 from jm1 without appointing a replacement fails
      await expect(
        usersService.setJournalManagerJournals(jm1.id, [j1.slug], sys.id),
      ).rejects.toBeInstanceOf(ConflictException);

      // 5. Handover j1 from jm1 to candidate
      const stored1 = await usersService.setJournalManagerJournals(
        candidate.id,
        [j1.slug],
        sys.id,
      );
      expect(stored1).toEqual([j1.slug]);

      const j1Holder = await membershipsRepo.findOneBy({
        journalId: j1.id,
        roleSlug: ROLE_SLUGS.JOURNAL_MANAGER,
      });
      expect(j1Holder?.userId).toBe(candidate.id);

      const j2Holder = await membershipsRepo.findOneBy({
        journalId: j2.id,
        roleSlug: ROLE_SLUGS.JOURNAL_MANAGER,
      });
      expect(j2Holder?.userId).toBe(jm1.id);

      // jm1 still retains journal_manager while holding j2, but was released from j1's paper and replaced by candidate
      const jm1EffectiveAfterFirst = await rbacService.getEffectiveForUser(
        jm1.id,
      );
      expect(jm1EffectiveAfterFirst.roleSlugs).toContain(
        ROLE_SLUGS.JOURNAL_MANAGER,
      );
      const subAssignees = await sectionAssignmentsRepo.findBy({
        submissionId: openSub.id,
      });
      expect(subAssignees.map((a) => a.sectionEditorId)).toEqual([
        candidate.id,
      ]);

      const handoversAfterFirst = await dataSource.query<HandoverRow[]>(
        `SELECT id, journal_id, actor_id, previous_manager_id, new_manager_id
         FROM journal_manager_handovers
         WHERE journal_id = $1`,
        [j1.id],
      );
      expect(handoversAfterFirst).toHaveLength(1);
      expect(handoversAfterFirst[0]).toMatchObject({
        journal_id: j1.id,
        actor_id: sys.id,
        previous_manager_id: jm1.id,
        new_manager_id: candidate.id,
      });

      // 6. Repeating the same handover is idempotent and inserts no duplicate audit row
      const repeated = await usersService.setJournalManagerJournals(
        candidate.id,
        [j1.slug],
        sys.id,
      );
      expect(repeated).toEqual([j1.slug]);
      const handoversAfterRepeat = await dataSource.query<
        Array<{ id: string }>
      >(`SELECT id FROM journal_manager_handovers WHERE journal_id = $1`, [
        j1.id,
      ]);
      expect(handoversAfterRepeat).toHaveLength(1);

      // Audit service surfaces the durable handover record with journal and actor metadata
      const auditHandovers = await auditLogService.findHandovers({
        journalSlug: j1.slug,
        page: 1,
        limit: 10,
      });
      expect(auditHandovers.total).toBe(1);
      expect(auditHandovers.items[0]).toMatchObject({
        journal: { slug: j1.slug },
        actor: { id: sys.id },
        previousManager: { id: jm1.id },
        newManager: { id: candidate.id },
      });

      await expect(
        usersService.setJournalManagerJournals(
          candidate.id,
          [j1.slug, j2.slug],
          sys.id,
        ),
      ).rejects.toMatchObject({
        response: { code: 'JOURNAL_APPOINTMENT_CONSENT_REQUIRED' },
      });
      expect(
        (
          await membershipsRepo.findOneByOrFail({
            journalId: j2.id,
            roleSlug: ROLE_SLUGS.JOURNAL_MANAGER,
          })
        ).userId,
      ).toBe(jm1.id);
      const secondInvite = await usersService.createRoleInvitation(
        sys.id,
        candidate.id,
        ROLE_SLUGS.JOURNAL_MANAGER,
        j2.slug,
      );
      await usersService.acceptRoleInvitation(candidate.id, secondInvite.id);

      // 7. Handover j2 as well -> jm1 holds zero manager seats and loses global journal_manager capability
      await usersService.setJournalManagerJournals(
        candidate.id,
        [j1.slug, j2.slug],
        sys.id,
      );
      const jm1EffectiveAfterAll = await rbacService.getEffectiveForUser(
        jm1.id,
      );
      expect(jm1EffectiveAfterAll.roleSlugs).not.toContain(
        ROLE_SLUGS.JOURNAL_MANAGER,
      );
      expect(
        await historyRepo.findBy({ userId: jm1.id, source: 'admin' }),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'journal_unassigned',
            journalSlug: j1.slug,
            actorId: sys.id,
          }),
          expect.objectContaining({
            action: 'journal_unassigned',
            journalSlug: j2.slug,
            actorId: sys.id,
          }),
          expect.objectContaining({
            action: 'role_revoked',
            roleSlug: ROLE_SLUGS.JOURNAL_MANAGER,
            actorId: sys.id,
          }),
        ]),
      );
      expect(
        await historyRepo.findBy({ userId: candidate.id, source: 'admin' }),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'journal_assigned',
            journalSlug: j1.slug,
            actorId: sys.id,
          }),
          expect.objectContaining({
            action: 'journal_assigned',
            journalSlug: j2.slug,
            actorId: sys.id,
          }),
        ]),
      );

      // A subsequent handover appends a row while the earlier record stays intact.
      const persistedHandovers = await dataSource.query<HandoverRow[]>(
        `SELECT id, journal_id, actor_id, previous_manager_id, new_manager_id
           FROM journal_manager_handovers WHERE journal_id = $1`,
        [j1.id],
      );
      expect(persistedHandovers).toEqual(handoversAfterFirst);
      await expect(
        dataSource.query(
          `SELECT tgname FROM pg_trigger
            WHERE tgrelid = 'journal_manager_handovers'::regclass
              AND NOT tgisinternal`,
        ),
      ).resolves.toEqual([]);
    });

    it('rejects revoked inviter authority and enforces journal-targeted invitation consent in PostgreSQL', async () => {
      const sys = await createUserWithRoles('sys-inv', [
        ROLE_SLUGS.AUTHOR,
        ROLE_SLUGS.SYSTEM_MANAGER,
      ]);
      const target = await createUserWithRoles('inv-target', [
        ROLE_SLUGS.AUTHOR,
      ]);
      const rival = await createUserWithRoles('inv-rival', [ROLE_SLUGS.AUTHOR]);
      const jInv = await journalsRepo.save(
        journalsRepo.create({
          slug: `pgjinv-${suffix}`,
          titleAr: `مجلة الدعوة ${suffix}`,
          titleEn: `Invitation Journal ${suffix}`,
          isActive: true,
        }),
      );
      const jOther = await journalsRepo.save(
        journalsRepo.create({
          slug: `pgjoth-${suffix}`,
          titleAr: `مجلة أخرى ${suffix}`,
          titleEn: `Other Journal ${suffix}`,
          isActive: true,
        }),
      );

      // 1. Revoked inviter authority cannot grant on acceptance
      const revokedInvite = await usersService.createRoleInvitation(
        sys.id,
        target.id,
        ROLE_SLUGS.EDITOR,
        jInv.slug,
      );
      await rbacService.assignRoles(sys.id, [ROLE_SLUGS.AUTHOR]);
      await expect(
        usersService.acceptRoleInvitation(target.id, revokedInvite.id),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(
        (await rbacService.getEffectiveForUser(target.id)).roleSlugs,
      ).not.toContain(ROLE_SLUGS.EDITOR);

      await expect(
        usersService.createRoleInvitation(
          sys.id,
          target.id,
          ROLE_SLUGS.EDITOR,
          jOther.slug,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(
        await roleInvRepo.countBy({
          inviteeUserId: target.id,
          journalId: jOther.id,
        }),
      ).toBe(0);

      // Restore system_manager to sys and clear the revoked invite before journal-targeted tests
      await rbacService.assignRoles(sys.id, [
        ROLE_SLUGS.AUTHOR,
        ROLE_SLUGS.SYSTEM_MANAGER,
      ]);
      await roleInvRepo.delete({ id: revokedInvite.id });

      // 2. Legacy invitation without journalId is refused cleanly
      const legacyInvite = await roleInvRepo.save(
        roleInvRepo.create({
          inviteeUserId: target.id,
          invitedByUserId: sys.id,
          roleSlug: ROLE_SLUGS.SECTION_EDITOR,
          journalId: null,
        }),
      );
      await expect(
        usersService.acceptRoleInvitation(target.id, legacyInvite.id),
      ).rejects.toMatchObject({
        response: { code: 'INVITATION_MISSING_JOURNAL' },
      });

      // 3. Section editor invitation seats only the offered journal upon acceptance
      const seInvite = await usersService.createRoleInvitation(
        sys.id,
        target.id,
        ROLE_SLUGS.SECTION_EDITOR,
        jOther.slug,
      );
      await usersService.acceptRoleInvitation(target.id, seInvite.id);
      const seJournals = await usersService.getSectionEditorJournals(target.id);
      expect(seJournals).toEqual([jOther.slug]);
      await expect(
        usersService.setSectionEditorJournals(
          target.id,
          [jOther.slug, jInv.slug],
          sys.id,
        ),
      ).rejects.toMatchObject({
        response: { code: 'JOURNAL_APPOINTMENT_CONSENT_REQUIRED' },
      });
      expect(await usersService.getSectionEditorJournals(target.id)).toEqual([
        jOther.slug,
      ]);

      // 4. Two competing editor invitations for the same vacant journal: only one can win, without overwriting or partial grant
      const edInv1 = await usersService.createRoleInvitation(
        sys.id,
        target.id,
        ROLE_SLUGS.EDITOR,
        jInv.slug,
      );
      const edInv2 = await usersService.createRoleInvitation(
        sys.id,
        rival.id,
        ROLE_SLUGS.EDITOR,
        jInv.slug,
      );
      const unrelated = await usersService.createRoleInvitation(
        sys.id,
        rival.id,
        ROLE_SLUGS.REVIEWER,
        jInv.slug,
      );
      const otherJournal = await usersService.createRoleInvitation(
        sys.id,
        rival.id,
        ROLE_SLUGS.EDITOR,
        jOther.slug,
      );
      const [edRes1, edRes2] = await Promise.allSettled([
        usersService.acceptRoleInvitation(target.id, edInv1.id),
        usersService.acceptRoleInvitation(rival.id, edInv2.id),
      ]);
      expect(
        [edRes1, edRes2].filter((r) => r.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        [edRes1, edRes2].filter((r) => r.status === 'rejected'),
      ).toHaveLength(1);

      const editorSeats = await membershipsRepo.findBy({
        journalId: jInv.id,
        roleSlug: ROLE_SLUGS.EDITOR,
      });
      expect(editorSeats).toHaveLength(1);
      const winnerId = editorSeats[0].userId;
      const loserId = winnerId === target.id ? rival.id : target.id;
      expect(
        (await rbacService.getEffectiveForUser(loserId)).roleSlugs,
      ).not.toContain(ROLE_SLUGS.EDITOR);

      const losingInvite = loserId === target.id ? edInv1 : edInv2;
      const winningInvite = loserId === target.id ? edInv2 : edInv1;
      expect(
        await roleInvRepo.findOneByOrFail({ id: winningInvite.id }),
      ).toMatchObject({ status: 'accepted' });
      expect(
        await roleInvRepo.findOneByOrFail({ id: losingInvite.id }),
      ).toMatchObject({
        status: 'cancelled',
        cancellationReason: 'position_filled',
      });
      for (const unaffected of [unrelated, otherJournal]) {
        expect(
          (await roleInvRepo.findOneByOrFail({ id: unaffected.id })).status,
        ).toBe('invited');
      }
      await expect(
        usersService.acceptRoleInvitation(loserId, losingInvite.id),
      ).rejects.toMatchObject({
        response: { code: 'INVITATION_POSITION_FILLED' },
      });
      expect(await usersService.listMyRoleInvitations(loserId, true)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: losingInvite.id,
            status: 'cancelled',
            cancellationReason: 'position_filled',
          }),
        ]),
      );
      expect(
        await dataSource.query(
          'SELECT id FROM notifications WHERE user_id = $1 AND type = $2',
          [loserId, 'editor_invitation_cancelled'],
        ),
      ).toHaveLength(1);

      await usersService.cancelRoleInvitation(rival.id, unrelated.id, sys.id);
      await roleInvRepo.update(otherJournal.id, {
        createdAt: new Date(Date.now() - 31 * 86400000),
      });
      const adminRows = await usersService.listForRoleAdmin({
        q: rival.email,
        limit: 1,
        offset: 0,
      });
      expect(adminRows.items[0].pendingRoleInvitations).toHaveLength(0);
      expect(adminRows.items[0].invitationHistory).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: unrelated.id,
            status: 'cancelled',
            cancellationReason: 'withdrawn',
          }),
          expect.objectContaining({ id: otherJournal.id, status: 'expired' }),
        ]),
      );
      expect(await usersService.listMyRoleInvitations(rival.id)).toHaveLength(
        0,
      );

      // Issuing a new editor invitation on the now-occupied journal rejects upfront
      await expect(
        usersService.createRoleInvitation(
          sys.id,
          loserId,
          ROLE_SLUGS.EDITOR,
          jInv.slug,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('updates browser permissions immediately when an invitation is accepted', async () => {
      const sys = await createUserWithRoles('session-sys', [
        ROLE_SLUGS.SYSTEM_MANAGER,
      ]);
      const invitee = await createUserWithRoles('session-invitee', [
        ROLE_SLUGS.AUTHOR,
      ]);
      await usersService.markEmailVerified(invitee.id);
      const journal = await journalsRepo.save(
        journalsRepo.create({
          slug: `pg-session-${suffix}`,
          titleAr: 'Session test',
          titleEn: 'Session test',
          isActive: true,
        }),
      );
      const invitation = await usersService.createRoleInvitation(
        sys.id,
        invitee.id,
        ROLE_SLUGS.EDITOR,
        journal.slug,
      );

      const browser = request.agent(app.getHttpServer());
      const login = await browser
        .post('/api/v1/auth/login')
        .send({ email: invitee.email, password: 'RegTestPass1!' })
        .expect(200);
      const { csrfToken } = login.body as { csrfToken: string };
      await browser.get('/api/v1/journals/editable').expect(403);
      await browser
        .post(`/api/v1/role-invitations/${invitation.id}/accept`)
        .set('x-csrf-token', csrfToken)
        .expect(201);
      const response = await browser
        .get('/api/v1/journals/editable')
        .expect(200);
      expect(response.body).toEqual([
        expect.objectContaining({ slug: journal.slug }),
      ]);

      const manager = await createUserWithRoles('session-manager', [
        ROLE_SLUGS.JOURNAL_MANAGER,
      ]);
      await membershipsRepo.save(
        membershipsRepo.create({
          userId: manager.id,
          journalId: journal.id,
          roleSlug: ROLE_SLUGS.JOURNAL_MANAGER,
        }),
      );
      const section = await sectionsRepo.save(
        sectionsRepo.create({
          journalId: journal.id,
          nameAr: 'Section test',
          nameEn: 'Section test',
          isActive: true,
        }),
      );
      await rbacService.assignRoles(invitee.id, [
        ROLE_SLUGS.AUTHOR,
        ROLE_SLUGS.EDITOR,
        ROLE_SLUGS.SECTION_EDITOR,
      ]);
      const scopedInvitation = await usersService.createRoleInvitation(
        sys.id,
        invitee.id,
        ROLE_SLUGS.SECTION_EDITOR,
        journal.slug,
      );
      const managerBrowser = request.agent(app.getHttpServer());
      const managerLogin = await managerBrowser
        .post('/api/v1/auth/login')
        .send({ email: manager.email, password: 'RegTestPass1!' })
        .expect(200);
      const { csrfToken: managerCsrfToken } = managerLogin.body as {
        csrfToken: string;
      };
      const candidatesUrl = `/api/v1/journals/${journal.slug}/section-editor-candidates`;
      const linksUrl = `/api/v1/journals/${journal.slug}/sections/${section.id}/editors`;
      await managerBrowser.get(candidatesUrl).expect(200, []);
      const editors = [{ userId: invitee.id, canRecordDecision: false }];
      const rejected = await managerBrowser
        .put(linksUrl)
        .set('x-csrf-token', managerCsrfToken)
        .send({ editors })
        .expect(400);
      expect(rejected.body).toMatchObject({
        code: 'JOURNAL_APPOINTMENT_CONSENT_REQUIRED',
      });
      await browser
        .post(`/api/v1/role-invitations/${scopedInvitation.id}/accept`)
        .set('x-csrf-token', csrfToken)
        .expect(201);
      const candidates = await managerBrowser.get(candidatesUrl).expect(200);
      expect(candidates.body).toEqual([
        { id: invitee.id, displayName: 'PG session-invitee' },
      ]);
      await managerBrowser
        .put(linksUrl)
        .set('x-csrf-token', managerCsrfToken)
        .send({ editors })
        .expect(200);
    });

    it('enforces explicit PDF approval, SHA-256 recording, public download parity, and FK retention in PostgreSQL', async () => {
      const author = await createUserWithRoles('pub-auth', [ROLE_SLUGS.AUTHOR]);
      const editor = await createUserWithRoles('pub-ed', [
        ROLE_SLUGS.AUTHOR,
        ROLE_SLUGS.EDITOR,
      ]);
      const copyeditor = await createUserWithRoles('pub-ce', [
        ROLE_SLUGS.AUTHOR,
        ROLE_SLUGS.COPYEDITOR,
      ]);

      const journal = await journalsRepo.save(
        journalsRepo.create({
          slug: `pgpub-${suffix}`,
          titleAr: `مجلة النشر ${suffix}`,
          titleEn: `Publish Journal ${suffix}`,
          isActive: true,
        }),
      );
      await membershipsRepo.save(
        membershipsRepo.create({
          userId: editor.id,
          journalId: journal.id,
          roleSlug: ROLE_SLUGS.EDITOR,
        }),
      );
      const issue = await issuesRepo.save(
        issuesRepo.create({
          journalId: journal.id,
          year: 2026,
          number: 1,
          status: JournalIssueStatus.OPEN,
          titleEn: `Issue 1 ${suffix}`,
        }),
      );

      const submission = await submissionsRepo.save(
        submissionsRepo.create({
          authorId: author.id,
          journalId: journal.id,
          slug: `pg-pub-sub-${suffix}`,
          title: `Approved Galley Paper ${suffix}`,
          abstract: 'Testing explicit PDF approval and checksums.',
          status: SubmissionStatus.COPYEDITING,
          productionStartedAt: new Date(),
        }),
      );
      const otherSubmission = await submissionsRepo.save(
        submissionsRepo.create({
          authorId: author.id,
          journalId: journal.id,
          slug: `pg-other-sub-${suffix}`,
          title: `Foreign Paper ${suffix}`,
          abstract: 'Other paper.',
          status: SubmissionStatus.COPYEDITING,
        }),
      );
      await copyeditRepo.save(
        copyeditRepo.create({
          submissionId: submission.id,
          copyeditorId: copyeditor.id,
          status: CopyeditAssignmentStatus.READY_FOR_REVIEW,
          slug: `pg-ce-${suffix}`,
        }),
      );

      const pdfBytes = minimalPdf(`Approved Galley ${suffix}`);
      const expectedSha256 = createHash('sha256')
        .update(pdfBytes)
        .digest('hex');

      const pdfStorageKey = `pg-approved-${suffix}.pdf`;
      writeFileSync(join(uploadDir, pdfStorageKey), pdfBytes);

      const truncatedStorageKey = `pg-truncated-${suffix}.pdf`;
      writeFileSync(join(uploadDir, truncatedStorageKey), pdfBytes);

      const docxStorageKey = `pg-draft-${suffix}.docx`;
      writeFileSync(join(uploadDir, docxStorageKey), Buffer.from('PK\x03\x04'));

      const otherPdfStorageKey = `pg-foreign-${suffix}.pdf`;
      writeFileSync(join(uploadDir, otherPdfStorageKey), pdfBytes);

      const approvedPdf = await filesRepo.save(
        filesRepo.create({
          submissionId: submission.id,
          storageKey: pdfStorageKey,
          originalName: 'final-galley.pdf',
          mimeType: 'application/pdf',
          sizeBytes: String(pdfBytes.length),
          kind: 'manuscript',
          fileStage: SubmissionFileStage.SUBMISSION,
          isPublic: false,
        }),
      );
      // An older file flagged public before publish must be demoted when approvedPdf is chosen
      const olderPublicPdf = await filesRepo.save(
        filesRepo.create({
          submissionId: submission.id,
          storageKey: pdfStorageKey,
          originalName: 'older-draft.pdf',
          mimeType: 'application/pdf',
          sizeBytes: String(pdfBytes.length),
          kind: 'manuscript',
          fileStage: SubmissionFileStage.SUBMISSION,
          isPublic: true,
        }),
      );
      const truncatedPdf = await filesRepo.save(
        filesRepo.create({
          submissionId: submission.id,
          storageKey: truncatedStorageKey,
          originalName: 'truncated.pdf',
          mimeType: 'application/pdf',
          sizeBytes: String(pdfBytes.length + 128),
          kind: 'manuscript',
          fileStage: SubmissionFileStage.SUBMISSION,
          isPublic: false,
        }),
      );
      const docxFile = await filesRepo.save(
        filesRepo.create({
          submissionId: submission.id,
          storageKey: docxStorageKey,
          originalName: 'manuscript.docx',
          mimeType:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          sizeBytes: '4',
          kind: 'manuscript',
          fileStage: SubmissionFileStage.SUBMISSION,
          isPublic: false,
        }),
      );
      const foreignPdf = await filesRepo.save(
        filesRepo.create({
          submissionId: otherSubmission.id,
          storageKey: otherPdfStorageKey,
          originalName: 'foreign.pdf',
          mimeType: 'application/pdf',
          sizeBytes: String(pdfBytes.length),
          kind: 'manuscript',
          fileStage: SubmissionFileStage.SUBMISSION,
          isPublic: false,
        }),
      );

      const editorActor: RequestUser = {
        sub: editor.id,
        email: editor.email,
        roleSlugs: [ROLE_SLUGS.AUTHOR, ROLE_SLUGS.EDITOR],
        permissionSlugs: [
          PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE,
          PERMISSION_SLUGS.COPYEDIT_PUBLISH,
        ],
      };

      // Reject non-PDF, foreign file, incomplete bytes, and missing UUID without changing status
      for (const badFileId of [
        docxFile.id,
        foreignPdf.id,
        truncatedPdf.id,
        randomUUID(),
      ]) {
        await expect(
          copyeditWorkflow.publishSubmission(
            submission.slug!,
            editorActor,
            issue.id,
            badFileId,
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
      }

      const subBeforePublish = await submissionsRepo.findOneByOrFail({
        id: submission.id,
      });
      expect(subBeforePublish.status).toBe(SubmissionStatus.COPYEDITING);
      const approvalsBeforePublish = await dataSource.query<
        Array<{ id: string }>
      >(`SELECT id FROM publication_approvals WHERE submission_id = $1`, [
        submission.id,
      ]);
      expect(approvalsBeforePublish).toHaveLength(0);

      // Publish with the explicitly selected PDF
      const published = await copyeditWorkflow.publishSubmission(
        submission.slug!,
        editorActor,
        issue.id,
        approvedPdf.id,
      );
      expect(published.status).toBe(SubmissionStatus.PUBLISHED);
      expect(published.issueId).toBe(issue.id);

      // Only the approved file is public
      const filesAfter = await filesRepo.findBy({
        submissionId: submission.id,
      });
      const publicFiles = filesAfter.filter((f) => f.isPublic);
      expect(publicFiles.map((f) => f.id)).toEqual([approvedPdf.id]);
      expect(filesAfter.find((f) => f.id === olderPublicPdf.id)?.isPublic).toBe(
        false,
      );

      // Approval row carries exact SHA-256 and approving editor
      const approvals = await dataSource.query<ApprovalRow[]>(
        `SELECT id, submission_id, file_id, approved_by, sha256
         FROM publication_approvals
         WHERE submission_id = $1`,
        [submission.id],
      );
      expect(approvals).toHaveLength(1);
      expect(approvals[0]).toMatchObject({
        submission_id: submission.id,
        file_id: approvedPdf.id,
        approved_by: editor.id,
        sha256: expectedSha256,
      });

      // Public download endpoint serves bytes matching the approval SHA-256
      const res = await request(app.getHttpServer())
        .get(
          `/api/v1/public/submissions/${encodeURIComponent(submission.slug!)}/files/${approvedPdf.id}`,
        )
        .buffer(true)
        .parse((response, callback) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const downloadedSha256 = createHash('sha256')
        .update(res.body as Buffer)
        .digest('hex');
      expect(downloadedSha256).toBe(expectedSha256);

      // Duplicate publish attempt cannot create a second approval
      await expect(
        copyeditWorkflow.publishSubmission(
          submission.slug!,
          editorActor,
          issue.id,
          approvedPdf.id,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      const approvalsAfterRetry = await dataSource.query<Array<{ id: string }>>(
        `SELECT id FROM publication_approvals WHERE submission_id = $1`,
        [submission.id],
      );
      expect(approvalsAfterRetry).toHaveLength(1);

      // FK constraint protects the approved file row from database deletion
      await expect(
        dataSource.query(`DELETE FROM submission_files WHERE id = $1`, [
          approvedPdf.id,
        ]),
      ).rejects.toThrow();

      // Service-level deletion/replacement checks database approval before unlinking bytes on disk
      await expect(
        submissionFileService.replaceSubmissionFilesOfKind(
          submission.id,
          'manuscript',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(existsSync(join(uploadDir, pdfStorageKey))).toBe(true);
    });
  },
);
