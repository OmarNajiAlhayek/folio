import { MigrationInterface, QueryRunner } from 'typeorm';

export class ExpandResearcherProfiles1785500000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE users
        ADD COLUMN featured_publication_ids uuid[] NOT NULL DEFAULT '{}',
        ADD COLUMN reviewer_profile_public boolean NOT NULL DEFAULT false,
        ADD COLUMN public_review_areas varchar(500)
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE users
        DROP COLUMN public_review_areas,
        DROP COLUMN reviewer_profile_public,
        DROP COLUMN featured_publication_ids
    `);
  }
}
