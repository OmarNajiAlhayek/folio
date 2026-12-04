import { MigrationInterface, QueryRunner } from 'typeorm';

const TABLES_WITHOUT_DEFAULT = [
  'ai_jobs',
  'audit_log',
  'auth_challenges',
  'copyedit_assignments',
  'copyedit_notes',
  'discussion_attachments',
  'editorial_board_members',
  'journal_issues',
  'journal_memberships',
  'journals',
  'notifications',
  'oauth_identities',
  'outbound_event_outbox',
  'permissions',
  'refresh_sessions',
  'review_assignments',
  'reviews',
  'role_invitations',
  'roles',
  'section_editors',
  'sections',
  'submission_files',
  'submissions',
  'users',
] as const;

const TABLES_WITH_V4_DEFAULT = [
  'corpus_documents',
  'journal_settings',
  'review_discussion_messages',
  'review_discussions',
  'section_editor_assignments',
] as const;

export class UseUuidV7Defaults1785600000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of [
      ...TABLES_WITHOUT_DEFAULT,
      ...TABLES_WITH_V4_DEFAULT,
    ]) {
      await queryRunner.query(
        `ALTER TABLE "public"."${table}" ALTER COLUMN "id" SET DEFAULT uuidv7()`,
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of TABLES_WITHOUT_DEFAULT) {
      await queryRunner.query(
        `ALTER TABLE "public"."${table}" ALTER COLUMN "id" DROP DEFAULT`,
      );
    }
    for (const table of TABLES_WITH_V4_DEFAULT) {
      await queryRunner.query(
        `ALTER TABLE "public"."${table}" ALTER COLUMN "id" SET DEFAULT uuid_generate_v4()`,
      );
    }
  }
}
