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
    await queryRunner.query(`
      DROP INDEX ix_submission_files_review_package_round;
      DELETE FROM submission_files WHERE review_package_round IS NOT NULL;
      ALTER TABLE submission_files DROP COLUMN review_package_round;
      ALTER TABLE submissions DROP COLUMN review_round_history;
    `);
  }
}
