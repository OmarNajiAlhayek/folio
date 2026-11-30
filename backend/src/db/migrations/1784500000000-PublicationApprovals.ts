import { MigrationInterface, QueryRunner } from 'typeorm';

export class PublicationApprovals1784500000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE publication_approvals (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        submission_id uuid NOT NULL REFERENCES submissions(id),
        file_id uuid NOT NULL REFERENCES submission_files(id),
        approved_by uuid NOT NULL,
        sha256 char(64) NOT NULL,
        approved_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    const rows = (await runner.query(
      'SELECT 1 FROM publication_approvals LIMIT 1',
    )) as unknown[];
    if (rows.length) {
      throw new Error('Preserve publication approvals before reverting');
    }
    await runner.query('DROP TABLE publication_approvals');
  }
}
