import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReviewCommentRelease1784800000000 implements MigrationInterface {
  name = 'ReviewCommentRelease1784800000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "reviews" ADD COLUMN "released_to_author_at" TIMESTAMPTZ',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "reviews" DROP COLUMN "released_to_author_at"',
    );
  }
}
