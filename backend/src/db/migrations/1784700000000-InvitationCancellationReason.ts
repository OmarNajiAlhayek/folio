import { MigrationInterface, QueryRunner } from 'typeorm';

export class InvitationCancellationReason1784700000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      'ALTER TABLE role_invitations ADD COLUMN cancellation_reason varchar(32)',
    );
    await runner.query(`
      WITH cancelled AS (
      UPDATE role_invitations i SET status = 'cancelled', resolved_at = now(), cancellation_reason = 'position_filled'
      WHERE i.status = 'invited' AND i."roleSlug" = 'editor'
        AND i.created_at >= now() - interval '30 days'
        AND EXISTS (SELECT 1 FROM journal_memberships m
                    WHERE m.journal_id = i.journal_id AND m.role_slug = 'editor')
      RETURNING id, invitee_user_id, journal_id
      )
      INSERT INTO notifications (id, user_id, type, title_key, body_key, params, href, idempotency_key)
      SELECT gen_random_uuid(), c.invitee_user_id, 'editor_invitation_cancelled',
        'Notifications.editorInvitationCancelled.title', 'Notifications.editorInvitationCancelled.body',
        jsonb_build_object('journalTitleEn', j.title_en, 'journalTitleAr', j.title_ar),
        '/dashboard', 'editor_invitation_cancelled:' || c.id
      FROM cancelled c JOIN journals j ON j.id = c.journal_id
      ON CONFLICT (idempotency_key) DO NOTHING
    `);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      'ALTER TABLE role_invitations DROP COLUMN cancellation_reason',
    );
  }
}
