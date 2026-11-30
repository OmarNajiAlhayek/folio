import { MigrationInterface, QueryRunner } from 'typeorm';

export class JournalRoleInvitations1784600000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE role_invitations
        ADD COLUMN journal_id uuid REFERENCES journals(id) ON DELETE RESTRICT;
      CREATE INDEX ix_role_invitations_invitee_status
        ON role_invitations (invitee_user_id, status);
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    const rows = (await runner.query(
      'SELECT 1 FROM role_invitations WHERE journal_id IS NOT NULL LIMIT 1',
    )) as unknown[];
    if (rows.length) {
      throw new Error(
        'Preserve journal-scoped invitation history before reverting this migration',
      );
    }
    await runner.query(
      'DROP INDEX IF EXISTS ix_role_invitations_invitee_status',
    );
    await runner.query('ALTER TABLE role_invitations DROP COLUMN journal_id');
  }
}
