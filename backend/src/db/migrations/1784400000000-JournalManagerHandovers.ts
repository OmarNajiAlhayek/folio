import { MigrationInterface, QueryRunner } from 'typeorm';

export class JournalManagerHandovers1784400000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE journal_manager_handovers (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        journal_id uuid NOT NULL,
        actor_id uuid NOT NULL,
        previous_manager_id uuid,
        new_manager_id uuid NOT NULL,
        recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE FUNCTION protect_journal_manager_handovers() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN
          RAISE EXCEPTION 'Journal manager handovers are append-only';
        END $$;
      CREATE TRIGGER journal_manager_handovers_append_only
        BEFORE UPDATE OR DELETE OR TRUNCATE ON journal_manager_handovers
        FOR EACH STATEMENT EXECUTE FUNCTION protect_journal_manager_handovers();
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    const rows = (await runner.query(
      'SELECT 1 FROM journal_manager_handovers LIMIT 1',
    )) as unknown[];
    if (rows.length) {
      throw new Error(
        'Preserve the administrative history before reverting this migration',
      );
    }
    await runner.query('DROP TABLE journal_manager_handovers');
    await runner.query('DROP FUNCTION protect_journal_manager_handovers()');
  }
}
