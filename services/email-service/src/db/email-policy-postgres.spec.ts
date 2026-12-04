import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { ADMIN_EMAIL_TEMPLATE_KEYS } from '@folio/shared';
import { validate } from 'class-validator';
import { DataSource } from 'typeorm';
import { PatchReminderPolicyDto } from '../admin/dto/patch-reminder-policy.dto';
import { EmailReminderPolicyEntity } from '../entities/email-reminder-policy.entity';
import { FailedEmailRetryerService } from '../handlers/failed-email-retryer.service';
import { ReminderPolicyService } from '../policy/reminder-policy.service';
import { dataSourceOptions } from './data-source';

const enabled =
  process.env.EMAIL_SQL_INTEGRATION === '1' &&
  (process.env.DB_DATABASE ?? '').startsWith('folio_email_sql_test_');

(enabled ? describe : describe.skip)('Email SQL policy on PostgreSQL', () => {
  let data: DataSource;

  beforeAll(async () => {
    if (dataSourceOptions.type !== 'postgres') {
      throw new Error('Expected PostgreSQL email configuration');
    }
    data = new DataSource({ ...dataSourceOptions, schema: 'email' });
    await data.initialize();
    await data.query('CREATE SCHEMA IF NOT EXISTS email');
    await data.runMigrations();
  });

  afterAll(async () => {
    if (data?.isInitialized) await data.destroy();
  });

  it('generates UUIDv7 keys for email log and reminder SQL inserts', async () => {
    const reference = randomUUID();
    const logs = await data.query(
      `INSERT INTO email.email_log (idempotency_key, recipient, template, context)
       VALUES ($1, 'test@example.test', 'reminder-due', '{}')
       RETURNING uuid_extract_version(id) AS version`,
      [reference],
    );
    const reminders = await data.query(
      `INSERT INTO email.reminder
         (assignment_slug, reviewer_id, reviewer_email, reviewer_display_name, kind, send_at)
       VALUES ($1, $1, 'test@example.test', 'Test reviewer', 'review_due_soon', now())
       RETURNING uuid_extract_version(id) AS version`,
      [reference],
    );
    expect(logs).toEqual([{ version: 7 }]);
    expect(reminders).toEqual([{ version: 7 }]);
  });

  it.each([3, 4, 5])(
    'checks the API, stored policy and database at %i days',
    async (value) => {
      const errors = await validate(
        Object.assign(new PatchReminderPolicyDto(), {
          reviewDueInDays: value,
          expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
        }),
      );
      expect(errors.length === 0).toBe(value >= 4);
      const repository = data.getRepository(EmailReminderPolicyEntity);
      const write = repository.update(1, { reviewDueInDays: value });
      if (value === 3) {
        await expect(write).rejects.toMatchObject({
          constraint: 'ck_email_reminder_policy_days',
        });
        return;
      }
      await expect(write).resolves.toMatchObject({ affected: 1 });
      const service = new ReminderPolicyService(
        repository,
        new ConfigService(),
      );
      const day = 86_400_000;
      await expect(service.getDueOffsetsMs()).resolves.toEqual({
        dueSoonMs: (value - 3) * day,
        overdueMs: (value + 1) * day,
      });
    },
  );

  it('has a stored template for every key supported by both admin APIs', async () => {
    const rows: { template_key: string }[] = await data.query(
      'SELECT DISTINCT template_key FROM email.email_template',
    );
    expect(rows.map((row) => row.template_key)).toEqual(
      expect.arrayContaining([...ADMIN_EMAIL_TEMPLATE_KEYS]),
    );
    expect(ADMIN_EMAIL_TEMPLATE_KEYS).not.toContain('section-editor-assigned');
  });

  it('claims a failed email once across workers and allows recovery once the lease expires', async () => {
    const id = randomUUID();
    await data.query(
      `
      INSERT INTO email.email_log (
        id, idempotency_key, recipient, template, context, status, next_retry_at,
        rendered_subject, rendered_html, rendered_text
      ) VALUES ($1, $2, 'test@example.test', 'reviewer-invited', '{}', 'failed',
        now() - interval '1 minute', 'A subject', '<p>Body</p>', 'Body')
    `,
      [id, id],
    );
    try {
      const provider = { send: jest.fn() };
      const first = new FailedEmailRetryerService(data, provider);
      const second = new FailedEmailRetryerService(data, provider);
      const claims = await Promise.all([
        first['claimDueRows'](),
        second['claimDueRows'](),
      ]);
      expect(claims.flat().filter((row) => row.id === id)).toHaveLength(1);
      await expect(
        data.query(
          `
        SELECT next_retry_at BETWEEN now() + interval '9 minutes 59 seconds'
          AND now() + interval '10 minutes' AS held FROM email.email_log WHERE id = $1
      `,
          [id],
        ),
      ).resolves.toEqual([{ held: true }]);
      await expect(second['claimDueRows']()).resolves.toEqual([]);
      await data.query(
        "UPDATE email.email_log SET next_retry_at = now() - interval '1 second' WHERE id = $1",
        [id],
      );
      await expect(second['claimDueRows']()).resolves.toEqual([
        expect.objectContaining({ id, retry_count: 0 }),
      ]);
    } finally {
      await data.query('DELETE FROM email.email_log WHERE id = $1', [id]);
    }
  });
});
