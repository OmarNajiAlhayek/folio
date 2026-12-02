import { MigrationInterface, QueryRunner } from 'typeorm';

export class WorkflowDiscussions1784900000000 implements MigrationInterface {
  name = 'WorkflowDiscussions1784900000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users ADD COLUMN discussion_emails_enabled boolean NOT NULL DEFAULT true;

      ALTER TABLE submissions
        ADD COLUMN production_started_at timestamptz,
        ADD COLUMN production_participant_ids uuid[] NOT NULL DEFAULT '{}';

      ALTER TABLE review_discussions
        ALTER COLUMN assignment_id DROP NOT NULL,
        ADD COLUMN submission_id uuid REFERENCES submissions(id) ON DELETE CASCADE,
        ADD COLUMN stage varchar(16),
        ADD COLUMN round integer,
        ADD COLUMN review_method varchar(32),
        ADD COLUMN closed boolean NOT NULL DEFAULT false,
        ADD COLUMN position integer NOT NULL DEFAULT 0;

      UPDATE review_discussions d
      SET submission_id = a.submission_id, stage = 'review', round = a.round,
          review_method = s.review_method::text
      FROM review_assignments a
      JOIN submissions s ON s.id = a.submission_id
      WHERE a.id = d.assignment_id;

      ALTER TABLE review_discussions
        ALTER COLUMN submission_id SET NOT NULL,
        ALTER COLUMN stage SET NOT NULL;
      CREATE INDEX ix_discussions_submission_stage
        ON review_discussions (submission_id, stage);

      CREATE TABLE discussion_participants (
        discussion_id uuid NOT NULL REFERENCES review_discussions(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (discussion_id, user_id)
      );
      INSERT INTO discussion_participants (discussion_id, user_id)
        SELECT d.id, a.reviewer_id
        FROM review_discussions d JOIN review_assignments a ON a.id = d.assignment_id
        UNION
        SELECT discussion_id, author_id FROM review_discussion_messages
        UNION
        SELECT m.discussion_id, n.user_id
        FROM notifications n
        JOIN review_discussion_messages m ON m.id::text = split_part(n.idempotency_key, ':', 2)
        JOIN users u ON u.id = n.user_id
        WHERE n.type = 'review_discussion_message'
          AND split_part(n.idempotency_key, ':', 1) = 'review_discussion_message'
          AND split_part(n.idempotency_key, ':', 3) = n.user_id::text;

      CREATE TABLE discussion_attachments (
        id uuid PRIMARY KEY,
        message_id uuid NOT NULL REFERENCES review_discussion_messages(id) ON DELETE CASCADE,
        original_name varchar(255) NOT NULL,
        contents bytea NOT NULL
      );
      CREATE INDEX ix_discussion_attachments_message ON discussion_attachments (message_id);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [{ hasWorkflowData }] = (await queryRunner.query(`
      SELECT (
        EXISTS (SELECT 1 FROM review_discussions WHERE assignment_id IS NULL)
        OR EXISTS (SELECT 1 FROM discussion_attachments)
        OR EXISTS (SELECT 1 FROM submissions WHERE production_started_at IS NOT NULL)
      ) AS "hasWorkflowData"
    `)) as { hasWorkflowData: boolean }[];
    if (hasWorkflowData) {
      throw new Error(
        'Export workflow discussion and production data before reverting this migration',
      );
    }
    await queryRunner.query(`
      DROP TABLE discussion_attachments;
      DROP TABLE discussion_participants;
      DROP INDEX ix_discussions_submission_stage;
      ALTER TABLE review_discussions
        ALTER COLUMN assignment_id SET NOT NULL,
        DROP COLUMN submission_id,
        DROP COLUMN stage,
        DROP COLUMN round,
        DROP COLUMN review_method,
        DROP COLUMN closed,
        DROP COLUMN position;
      ALTER TABLE submissions
        DROP COLUMN production_started_at,
        DROP COLUMN production_participant_ids;
      ALTER TABLE users DROP COLUMN discussion_emails_enabled;
    `);
  }
}
