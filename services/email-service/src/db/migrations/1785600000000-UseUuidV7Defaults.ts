import { MigrationInterface, QueryRunner } from 'typeorm';

const UUID_PK_TABLES = ['email_log', 'reminder'] as const;

export class UseUuidV7Defaults1785600000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of UUID_PK_TABLES) {
      await queryRunner.query(
        `ALTER TABLE "email"."${table}" ALTER COLUMN "id" SET DEFAULT uuidv7()`,
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of UUID_PK_TABLES) {
      await queryRunner.query(
        `ALTER TABLE "email"."${table}" ALTER COLUMN "id" DROP DEFAULT`,
      );
    }
  }
}
