import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddResearcherProfiles1785300000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE users
        ADD COLUMN bio text,
        ADD COLUMN profile_public boolean NOT NULL DEFAULT false
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE users
        DROP COLUMN profile_public,
        DROP COLUMN bio
    `);
  }
}
