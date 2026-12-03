import { MigrationInterface, QueryRunner } from 'typeorm';

export class NormalizeLegacyAssignmentStatuses1785100000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      'UPDATE review_assignments SET status = $1 WHERE status::text = $2',
      ['accepted', 'pending'],
    );
    await runner.query(
      'UPDATE copyedit_assignments SET status = $1 WHERE status::text = $2',
      ['ready_for_review', 'completed'],
    );
  }

  async down(): Promise<void> {
    // The converted rows have the same valid statuses as newer assignments.
  }
}
