import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReviewRoundHistory1785000000000 implements MigrationInterface {
  name = 'ReviewRoundHistory1785000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE submissions ADD COLUMN review_round_history jsonb NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE submission_files ADD COLUMN review_package_round integer;
      CREATE INDEX ix_submission_files_review_package_round
        ON submission_files (submission_id, review_package_round)
        WHERE review_package_round IS NOT NULL;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [{ hasHistory }] = (await queryRunner.query(`
      SELECT (
        EXISTS (SELECT 1 FROM submissions WHERE review_round_history <> '[]'::jsonb)
        OR EXISTS (SELECT 1 FROM submission_files WHERE review_package_round IS NOT NULL)
      ) AS "hasHistory"
    `)) as { hasHistory: boolean }[];
    if (hasHistory) {
      throw new Error('Preserve review round history before reverting');
    }
    await queryRunner.query(`
      DROP INDEX ix_submission_files_review_package_round;
      ALTER TABLE submission_files DROP COLUMN review_package_round;
      ALTER TABLE submissions DROP COLUMN review_round_history;
    `);
  }
}
