import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource, QueryRunner, Repository } from 'typeorm';
import { OneEditorPerJournal1784000000000 } from '../src/db/migrations/1784000000000-OneEditorPerJournal';
import { SubmissionJournalRequired1783300000000 } from '../src/db/migrations/1783300000000-SubmissionJournalRequired';
import { InvitationCancellationReason1784700000000 } from '../src/db/migrations/1784700000000-InvitationCancellationReason';
import { ReviewRoundHistory1785000000000 } from '../src/db/migrations/1785000000000-ReviewRoundHistory';
import { NormalizeLegacyAssignmentStatuses1785100000000 } from '../src/db/migrations/1785100000000-NormalizeLegacyAssignmentStatuses';
import { RemoveHandoverTrigger1785200000000 } from '../src/db/migrations/1785200000000-RemoveHandoverTrigger';
import { PatchResearcherProfileDto } from '../src/auth/dto/patch-researcher-profile.dto';
import { validate } from 'class-validator';
import { ReviewAssignment } from '../src/entities/review-assignment.entity';
import { ReviewerDirectoryService } from '../src/submissions/reviewer-directory.service';
import { JournalReviewersService } from '../src/submissions/journal-reviewers.service';
import { reviewerHistoryScope } from '../src/submissions/reviewer-history-scope';
import { PatchReminderPolicyDto } from '../src/admin-email/dto/patch-reminder-policy.dto';
import { EDITORIAL_BOARD_ROLES } from '../src/entities/editorial-board-member.entity';
import { EditorialBoardMemberDto } from '../src/journals/dto/editorial-board.dto';

const database = process.env.DB_DATABASE ?? '';
const enabled =
  process.env.SQL_BUSINESS_RULES_INTEGRATION === '1' &&
  database.startsWith('folio_sql_');

(enabled ? describe : describe.skip)('SQL business rules on PostgreSQL', () => {
  let data: DataSource;
  let runner: QueryRunner;

  beforeAll(async () => {
    data = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT ?? 5432),
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      database,
    });
    await data.initialize();
  });

  beforeEach(async () => {
    runner = data.createQueryRunner();
    await runner.startTransaction();
    await runner.query('SET LOCAL search_path TO pg_temp');
    await runner.query("SET LOCAL TIME ZONE 'UTC'");
  });

  afterEach(async () => {
    await runner?.rollbackTransaction();
    await runner?.release();
  });

  afterAll(async () => {
    if (data?.isInitialized) await data.destroy();
  });

  it('converts only the two legacy statuses and can be reapplied safely', async () => {
    await runner.query(`
      CREATE TEMP TABLE review_assignments (id serial PRIMARY KEY, status varchar NOT NULL);
      CREATE TEMP TABLE copyedit_assignments (id serial PRIMARY KEY, status varchar NOT NULL);
      INSERT INTO review_assignments (status) VALUES ('pending'), ('invited'), ('completed');
      INSERT INTO copyedit_assignments (status) VALUES ('completed'), ('active'), ('awaiting_author');
    `);
    const migration = new NormalizeLegacyAssignmentStatuses1785100000000();
    await migration.up(runner);
    await migration.up(runner);
    await expect(
      runner.query('SELECT status FROM review_assignments ORDER BY id'),
    ).resolves.toEqual([
      { status: 'accepted' },
      { status: 'invited' },
      { status: 'completed' },
    ]);
    await expect(
      runner.query('SELECT status FROM copyedit_assignments ORDER BY id'),
    ).resolves.toEqual([
      { status: 'ready_for_review' },
      { status: 'active' },
      { status: 'awaiting_author' },
    ]);
  });

  it('refuses to revert round history with preserved data and permits an empty revert', async () => {
    await runner.query(`
      CREATE TEMP TABLE submissions (id int PRIMARY KEY);
      CREATE TEMP TABLE submission_files (submission_id int NOT NULL);
    `);
    const migration = new ReviewRoundHistory1785000000000();
    await migration.up(runner);
    await runner.query("INSERT INTO submissions VALUES (1, '[{}]')");
    await expect(migration.down(runner)).rejects.toThrow(
      'Preserve review round history',
    );
    await runner.query("UPDATE submissions SET review_round_history = '[]'");
    await runner.query('INSERT INTO submission_files VALUES (1, 0)');
    await expect(migration.down(runner)).rejects.toThrow(
      'Preserve review round history',
    );
    await expect(
      runner.query('SELECT review_package_round FROM submission_files'),
    ).resolves.toEqual([{ review_package_round: 0 }]);
    await runner.query(
      'UPDATE submission_files SET review_package_round = NULL',
    );
    await migration.down(runner);
    await expect(
      runner.query('SELECT * FROM submission_files'),
    ).resolves.toEqual([{ submission_id: 1 }]);
  });

  it('retains the oldest legacy editor and allows other memberships', async () => {
    await runner.query(`
      CREATE TEMP TABLE journal_memberships (
        id integer PRIMARY KEY, role_slug text, journal_id integer, created_at date
      );
      INSERT INTO journal_memberships VALUES
        (1, 'editor', 1, '2026-01-01'), (2, 'editor', 1, '2026-01-01'),
        (3, 'editor', 1, '2026-02-01'), (4, 'editor', 2, '2026-02-01'),
        (5, 'reviewer', 1, '2026-02-01');
    `);
    await new OneEditorPerJournal1784000000000().up(runner);
    await expect(
      runner.query('SELECT id FROM journal_memberships ORDER BY id'),
    ).resolves.toEqual([{ id: 1 }, { id: 4 }, { id: 5 }]);
    await expect(
      runner.query(
        "INSERT INTO journal_memberships VALUES (6, 'editor', 1, CURRENT_DATE)",
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('backfills historical journals by the first discipline or fallback', async () => {
    await runner.query(`
      CREATE TEMP TABLE journals (id int, slug text, discipline_label text);
      CREATE TEMP TABLE submissions (id int, journal_id int, disciplines text[]);
      INSERT INTO journals VALUES (1, 'basj', 'default'), (2, 'science', 'science');
      INSERT INTO submissions VALUES
        (1, NULL, ARRAY['science']), (2, NULL, ARRAY['other', 'science']),
        (3, 2, NULL), (4, NULL, NULL);
    `);
    await new SubmissionJournalRequired1783300000000().up(runner);
    await expect(
      runner.query('SELECT journal_id FROM submissions ORDER BY id'),
    ).resolves.toEqual([
      { journal_id: 2 },
      { journal_id: 1 },
      { journal_id: 2 },
      { journal_id: 1 },
    ]);
  });

  it('backfills legacy role flags without duplicating existing memberships', async () => {
    await runner.query(`
      CREATE TEMP TABLE users (id int, is_editor bool, is_reviewer bool);
      CREATE TEMP TABLE roles (id int, slug text);
      CREATE TEMP TABLE user_roles (user_id int, role_id int);
      INSERT INTO users VALUES (1, true, true), (2, false, false);
      INSERT INTO roles VALUES (1, 'author'), (2, 'editor'), (3, 'reviewer');
      INSERT INTO user_roles VALUES (1, 2);
    `);
    const script = readFileSync(
      join(__dirname, '../scripts/backfill-legacy-user-flags.sql'),
      'utf8',
    );
    await runner.query(script);
    await runner.query(script);
    await expect(
      runner.query('SELECT * FROM user_roles ORDER BY user_id, role_id'),
    ).resolves.toEqual([
      { user_id: 1, role_id: 2 },
      { user_id: 1, role_id: 3 },
      { user_id: 2, role_id: 1 },
    ]);
  });

  it('backfills editor invitation cancellations at the inclusive 30-day boundary', async () => {
    await runner.query(`
      CREATE TEMP TABLE journals (id int, title_en text, title_ar text);
      CREATE TEMP TABLE journal_memberships (journal_id int, role_slug text);
      CREATE TEMP TABLE role_invitations (
        id int, status text, "roleSlug" text, created_at timestamptz,
        resolved_at timestamptz, invitee_user_id int, journal_id int
      );
      CREATE TEMP TABLE notifications (
        id uuid, user_id int, type text, title_key text, body_key text,
        params jsonb, href text, idempotency_key text UNIQUE
      );
      INSERT INTO journals VALUES (1, 'First', 'First'), (2, 'Second', 'Second');
      INSERT INTO journal_memberships VALUES (1, 'editor');
      INSERT INTO role_invitations VALUES
        (1, 'invited', 'editor', now() - interval '30 days', NULL, 101, 1),
        (2, 'invited', 'editor', now() - interval '30 days 1 second', NULL, 102, 1),
        (3, 'invited', 'editor', now(), NULL, 103, 2),
        (4, 'invited', 'journal_manager', now(), NULL, 104, 1);
    `);
    await new InvitationCancellationReason1784700000000().up(runner);
    await expect(
      runner.query(
        'SELECT id FROM role_invitations WHERE cancellation_reason = $1',
        ['position_filled'],
      ),
    ).resolves.toEqual([{ id: 1 }]);
    await expect(
      runner.query('SELECT user_id, idempotency_key FROM notifications'),
    ).resolves.toEqual([
      { user_id: 101, idempotency_key: 'editor_invitation_cancelled:1' },
    ]);
  });

  it.each([3, 4, 5])(
    'checks the public reminder policy DTO at %i days',
    async (value) => {
      const errors = await validate(
        Object.assign(new PatchReminderPolicyDto(), {
          reviewDueInDays: value,
          expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
        }),
      );
      expect(errors.length === 0).toBe(value >= 4);
    },
  );

  it('scopes reviewer workload, metrics and paginated history on real assignments', async () => {
    const reviewer = randomUUID();
    const former = randomUUID();
    const newMember = randomUUID();
    const actor = {
      sub: randomUUID(),
      email: 'editor@example.test',
      roleSlugs: ['editor'],
      permissionSlugs: ['submission.view_editor_queue'],
    };
    await runner.query(`
      CREATE TEMP TABLE journals (id text PRIMARY KEY, slug text, title_en text, title_ar text);
      CREATE TEMP TABLE users (
        id uuid PRIMARY KEY, display_name text, email text, affiliation text,
        willing_to_review boolean, reviewer_available boolean, reviewer_unavailable_until date
      );
      CREATE TEMP TABLE submissions (
        id int PRIMARY KEY, journal_id text, status text, author_id uuid,
        contributors jsonb, title text, slug text
      );
      CREATE TEMP TABLE review_assignments (
        id int PRIMARY KEY, submission_id int, reviewer_id uuid, status varchar,
        assigned_at timestamptz, responded_at timestamptz, review_due_at timestamptz,
        response_due_at timestamptz, round int
      );
      CREATE TEMP TABLE reviews (assignment_id int, submitted_at timestamptz, recommendation text);
      CREATE TEMP TABLE section_editor_assignments (submission_id int, section_editor_id uuid);
      INSERT INTO journals VALUES ('journal-a', 'a', 'Journal A', 'A'), ('journal-b', 'b', 'Journal B', 'B');
    `);
    await runner.query(
      `
      INSERT INTO submissions VALUES
        (1, 'journal-a', 'under_review', $1, NULL, 'Local paper', 'local'),
        (2, 'journal-b', 'under_review', $1, NULL, 'Other journal', 'other'),
        (3, 'journal-a', 'under_review', $1, NULL, 'Another local paper', 'another'),
        (4, 'journal-a', 'under_review', $2, NULL, 'Own paper', 'own'),
        (5, 'journal-a', 'under_review', $1, '[{"email":" EDITOR@EXAMPLE.TEST "}]', 'Contributed', 'contributed'),
        (6, 'journal-a', 'draft', $1, NULL, 'Draft paper', 'draft')
      `,
      [randomUUID(), actor.sub],
    );
    await runner.query(
      'INSERT INTO section_editor_assignments VALUES (1, $1)',
      [actor.sub],
    );
    await runner.query(
      `
      INSERT INTO review_assignments VALUES
        (1, 1, $1, 'completed', '2026-01-01', '2026-01-02', '2026-01-03', NULL, 0),
        (2, 1, $1, 'completed', '2026-01-01', '2026-01-02', '2026-01-03', NULL, 1),
        (3, 1, $1, 'completed', '2026-01-01', '2026-01-02', NULL, NULL, 2),
        (4, 1, $1, 'invited', '2026-01-01', NULL, NULL, '2026-01-04', 3),
        (5, 1, $1, 'accepted', '2026-01-01', NULL, NULL, NULL, 4),
        (6, 1, $1, 'declined', '2026-01-01', NULL, NULL, NULL, 5),
        (7, 2, $1, 'invited', '2026-01-02', NULL, NULL, NULL, 0),
        (8, 2, $1, 'completed', '2026-01-02', NULL, NULL, NULL, 1),
        (9, 3, $1, 'completed', '2026-01-02', NULL, NULL, NULL, 0),
        (10, 4, $1, 'declined', '2026-01-02', NULL, NULL, NULL, 0),
        (11, 5, $1, 'declined', '2026-01-02', NULL, NULL, NULL, 0),
        (12, 6, $1, 'declined', '2026-01-02', NULL, NULL, NULL, 0),
        (13, 1, $1, 'accepted', '2026-01-01', NULL, now() - interval '1 minute', NULL, 6)
    `,
      [reviewer],
    );
    await runner.query(`
      INSERT INTO reviews VALUES
        (1, '2026-01-03', 'accept'), (2, '2026-01-03 00:00:01Z', 'accept'),
        (3, '2026-01-03', 'accept'), (8, '2026-01-03', 'reject'),
        (9, '2026-01-03', 'minor_revision');
    `);
    await runner.query(
      `INSERT INTO users VALUES
        ($1, 'Alice', 'alice@example.test', NULL, true, true, NULL),
        ($2, 'Former Reviewer', 'past@example.test', NULL, false, false, NULL),
        ($3, 'New Reviewer', 'new@example.test', NULL, false, true, NULL)`,
      [reviewer, former, newMember],
    );
    await runner.query(
      `INSERT INTO review_assignments
       SELECT id, 1, $1, 'declined', '2026-01-01', NULL, NULL, NULL, id - 20
       FROM generate_series(20, 45) AS id`,
      [former],
    );
    const assignments = {
      query: runner.query.bind(runner),
      find: jest.fn().mockResolvedValue([]),
    } as unknown as Repository<ReviewAssignment>;
    const staffJournals = jest.fn().mockResolvedValue(['journal-a']);
    const access = {
      editorQueueJournalIds: staffJournals,
      getBySlugOrThrow: jest
        .fn()
        .mockResolvedValue({ id: 1, journalId: 'journal-a' }),
      assertStaffSubmissionScope: jest.fn(),
      assertEditorQueueSubmissionVisible: jest.fn(),
    } as never;
    const memberships = {
      listUserIdsForJournal: jest.fn().mockResolvedValue([reviewer, newMember]),
    } as never;
    const service = new ReviewerDirectoryService(
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ id: reviewer, reviewerAvailable: true }),
      } as never,
      assignments,
      { userHasPermission: jest.fn().mockResolvedValue(true) } as never,
      memberships,
      access,
    );
    const scope = reviewerHistoryScope('journal-a', actor, true);
    expect(
      (await service.loadAggregates([reviewer], scope)).get(reviewer),
    ).toMatchObject({
      invitations: 8,
      accepted: 6,
      completed: 4,
      declined: 1,
      active: 3,
      overdue: 1,
      dueTracked: 2,
      onTime: 1,
    });
    const chief = await service.getReviewerDetail('local', reviewer, actor);
    expect(chief.capacity.active).toBe(4);
    expect(chief.recommendations).toEqual({ accept: 3, minor_revision: 1 });
    expect(new Set(chief.recent.map((item) => item.submission?.slug))).toEqual(
      new Set(['local', 'another']),
    );

    staffJournals.mockResolvedValue([]);
    const section = await service.getReviewerDetail('local', reviewer, {
      ...actor,
      roleSlugs: ['section_editor'],
    });
    expect(section.stats).toMatchObject({
      invitations: 7,
      completed: 3,
      avgDaysToComplete: 1,
    });
    expect(section.recommendations).toEqual({ accept: 3 });
    expect(
      section.recent.every((item) => item.submission?.slug === 'local'),
    ).toBe(true);

    const journalReviewers = new JournalReviewersService(
      {
        find: jest.fn().mockResolvedValue([{ slug: 'a' }, { slug: 'b' }]),
        findOneBy: jest.fn(({ slug }: { slug: string }) =>
          ['a', 'b'].includes(slug) ? { id: `journal-${slug}` } : null,
        ),
      } as never,
      assignments,
      memberships,
      access,
      service,
    );
    await expect(
      journalReviewers.listReviewers('a', actor),
    ).rejects.toMatchObject({ status: 403 });
    staffJournals.mockResolvedValue(['journal-a']);
    await expect(
      journalReviewers.listReviewers('b', actor),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      journalReviewers.listReviewers('unknown', actor),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      journalReviewers.getReviewer('a', randomUUID(), actor),
    ).rejects.toMatchObject({ status: 404 });
    const manager = { ...actor, roleSlugs: ['journal_manager'] };
    const directory = await journalReviewers.listReviewers('a', manager);
    expect(directory.total).toBe(3);
    expect(directory.items).toMatchObject([
      {
        id: reviewer,
        currentMember: true,
        stats: { completed: 4, overdue: 1 },
      },
      { id: former, currentMember: false, stats: { declined: 26 } },
      {
        id: newMember,
        currentMember: true,
        willingToReview: false,
        stats: { invitations: 0 },
      },
    ]);
    expect(
      (
        await journalReviewers.listReviewers('a', actor, 1, 'PAST@EXAMPLE')
      ).items.map(({ id }) => id),
    ).toEqual([former]);
    staffJournals.mockResolvedValue(['journal-a', 'journal-b']);
    expect(
      (await journalReviewers.listJournals(actor)).map(({ slug }) => slug),
    ).toEqual(['a', 'b']);
    const history = await journalReviewers.getReviewer('a', reviewer, manager);
    expect(history.history.items).toHaveLength(8);
    expect(history.history.items[1]).toMatchObject({ round: 6, overdue: true });
    const first = await journalReviewers.getReviewer('a', former, actor);
    const second = await journalReviewers.getReviewer('a', former, actor, 2);
    expect(first.history).toMatchObject({ pageSize: 25, total: 26 });
    expect(first.history.items).toHaveLength(25);
    expect(
      second.history.items.map(({ assignmentId }) => assignmentId),
    ).toEqual([20]);
    expect(
      first.history.items.some(
        ({ assignmentId }) =>
          assignmentId === second.history.items[0].assignmentId,
      ),
    ).toBe(false);
  });

  it.each([0, 1, 50, 51])(
    'aligns the reviewer capacity DTO and database at %i',
    async (value) => {
      const errors = await validate(
        Object.assign(new PatchResearcherProfileDto(), {
          reviewerMaxActiveReviews: value,
        }),
      );
      const valid = !errors.some(
        (error) => error.property === 'reviewerMaxActiveReviews',
      );
      expect(valid).toBe(value >= 1 && value <= 50);
      const id = randomUUID();
      const write = runner.query(
        `INSERT INTO public.users (id, email, display_name, reviewer_max_active_reviews, profile_slug)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, `${id}@example.test`, 'Test', value, `reviewer-${id}`],
      );
      if (valid) await expect(write).resolves.toBeDefined();
      else
        await expect(write).rejects.toMatchObject({
          constraint: 'ck_users_reviewer_max_active_reviews',
        });
    },
  );

  it('aligns the editorial board role list and name requirement with PostgreSQL', async () => {
    const journalId = randomUUID();
    await runner.query(
      'INSERT INTO public.journals (id, slug, title_en, title_ar) VALUES ($1, $2, $3, $3)',
      [journalId, `b-${journalId}`, 'Test journal'],
    );
    for (const role of EDITORIAL_BOARD_ROLES) {
      const dtoErrors = await validate(
        Object.assign(new EditorialBoardMemberDto(), {
          role,
          nameEn: 'Member',
        }),
      );
      expect(dtoErrors).toEqual([]);
      await runner.query(
        'INSERT INTO public.editorial_board_members (id, journal_id, role, name_en) VALUES ($1, $2, $3, $4)',
        [randomUUID(), journalId, role, 'Member'],
      );
    }
    const invalidRoleErrors = await validate(
      Object.assign(new EditorialBoardMemberDto(), {
        role: 'unknown_role',
        nameEn: 'Member',
      }),
    );
    expect(invalidRoleErrors.map((e) => e.property)).toContain('role');
    await expect(
      runner.query(
        'INSERT INTO public.editorial_board_members (id, journal_id, role) VALUES ($1, $2, $3)',
        [randomUUID(), journalId, EDITORIAL_BOARD_ROLES[0]],
      ),
    ).rejects.toMatchObject({ constraint: 'ck_editorial_board_members_name' });
  });

  it('drops the handover append-only trigger while preserving existing records', async () => {
    await runner.query('SET LOCAL search_path TO public');
    const migration = new RemoveHandoverTrigger1785200000000();
    await migration.down(runner);
    const journalId = randomUUID();
    const actorId = randomUUID();
    const newManagerId = randomUUID();
    await runner.query(
      'INSERT INTO journal_manager_handovers (journal_id, actor_id, previous_manager_id, new_manager_id) VALUES ($1, $2, NULL, $3)',
      [journalId, actorId, newManagerId],
    );
    await runner.query('SAVEPOINT before_blocked_delete');
    try {
      await expect(
        runner.query(
          'DELETE FROM journal_manager_handovers WHERE journal_id = $1',
          [journalId],
        ),
      ).rejects.toThrow('Journal manager handovers are append-only');
    } finally {
      await runner.query('ROLLBACK TO SAVEPOINT before_blocked_delete');
    }
    await migration.up(runner);
    await expect(
      runner.query(
        'SELECT journal_id, actor_id, previous_manager_id, new_manager_id FROM journal_manager_handovers WHERE journal_id = $1',
        [journalId],
      ),
    ).resolves.toEqual([
      {
        journal_id: journalId,
        actor_id: actorId,
        previous_manager_id: null,
        new_manager_id: newManagerId,
      },
    ]);
    await expect(
      runner.query(
        'DELETE FROM journal_manager_handovers WHERE journal_id = $1',
        [journalId],
      ),
    ).resolves.toBeDefined();
  });

  it.each([
    [1899, 1, null, 'ck_journal_issues_year_range'],
    [1900, 1, null, null],
    [2200, 1, 1, null],
    [2201, 1, null, 'ck_journal_issues_year_range'],
    [2026, 0, null, 'ck_journal_issues_number_positive'],
    [2026, 1, 0, 'ck_journal_issues_volume_positive'],
  ] as const)(
    'checks issue bounds for year %i, number %i and volume %s',
    async (year, number, volume, constraint) => {
      const journalId = randomUUID();
      await runner.query(
        'INSERT INTO public.journals (id, slug, title_en, title_ar) VALUES ($1, $2, $3, $3)',
        [journalId, `i-${journalId}`, 'Test journal'],
      );
      const write = runner.query(
        'INSERT INTO public.journal_issues (id, journal_id, year, number, volume) VALUES ($1, $2, $3, $4, $5)',
        [randomUUID(), journalId, year, number, volume],
      );
      if (constraint) await expect(write).rejects.toMatchObject({ constraint });
      else await expect(write).resolves.toBeDefined();
    },
  );

  it('allows the corpus source kinds and rejects an unknown source kind', async () => {
    const kinds = ['folio_submission', 'back_catalog', 'external_oa', 'web'];
    const insertSource = (kind: string) =>
      runner.query(
        'INSERT INTO public.corpus_documents (source_kind, source_ref) VALUES ($1, $2)',
        [kind, randomUUID()],
      );
    for (const kind of kinds) await insertSource(kind);
    await expect(insertSource('unknown')).rejects.toMatchObject({
      constraint: 'CHK_corpus_documents_source_kind',
    });
  });
});
