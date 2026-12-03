import { MigrationInterface, QueryRunner } from 'typeorm';

export class RemoveHandoverTrigger1785200000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DROP TRIGGER IF EXISTS journal_manager_handovers_append_only ON journal_manager_handovers;
      DROP FUNCTION IF EXISTS protect_journal_manager_handovers();
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE OR REPLACE FUNCTION protect_journal_manager_handovers() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN
          RAISE EXCEPTION 'Journal manager handovers are append-only';
        END $$;
      DROP TRIGGER IF EXISTS journal_manager_handovers_append_only ON journal_manager_handovers;
      CREATE TRIGGER journal_manager_handovers_append_only
        BEFORE UPDATE OR DELETE OR TRUNCATE ON journal_manager_handovers
        FOR EACH STATEMENT EXECUTE FUNCTION protect_journal_manager_handovers();
    `);
  }
}
