import { MigrationInterface, QueryRunner } from 'typeorm';

export class UserRoleHistory1785700000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE user_role_history (
        id uuid PRIMARY KEY DEFAULT uuidv7(),
        user_id uuid NOT NULL,
        occurred_at timestamptz(3) NOT NULL DEFAULT statement_timestamp(),
        action text NOT NULL,
        role_slug text NOT NULL,
        actor_id uuid,
        actor_name text,
        source text NOT NULL,
        journal_id uuid,
        journal_slug text
      );
      CREATE INDEX ix_user_role_history_timeline
        ON user_role_history (user_id, occurred_at, id);

      CREATE FUNCTION append_user_role_history(
        target_id uuid, event_action text, event_role text, event_journal uuid
      ) RETURNS void LANGUAGE plpgsql AS $$
      DECLARE
        actor uuid := nullif(current_setting('folio.role_history_actor', true), '')::uuid;
        origin text := coalesce(nullif(current_setting('folio.role_history_source', true), ''), 'system');
      BEGIN
        INSERT INTO user_role_history
          (user_id, action, role_slug, actor_id, actor_name, source, journal_id, journal_slug)
        VALUES (
          target_id, event_action, event_role, actor,
          (SELECT display_name FROM users WHERE id = actor),
          origin, event_journal, (SELECT slug FROM journals WHERE id = event_journal)
        );
      END;
      $$;

      CREATE FUNCTION record_user_role_history() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'UPDATE' AND (OLD.user_id, OLD.role_id) = (NEW.user_id, NEW.role_id) THEN
          RETURN NULL;
        END IF;
        IF TG_OP <> 'INSERT' THEN
          PERFORM append_user_role_history(OLD.user_id, 'role_revoked', slug, NULL)
            FROM roles WHERE id = OLD.role_id;
        END IF;
        IF TG_OP <> 'DELETE' THEN
          PERFORM append_user_role_history(NEW.user_id, 'role_granted', slug, NULL)
            FROM roles WHERE id = NEW.role_id;
        END IF;
        RETURN NULL;
      END;
      $$;

      CREATE FUNCTION record_journal_role_history() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'UPDATE' AND (OLD.user_id, OLD.role_slug, OLD.journal_id)
          = (NEW.user_id, NEW.role_slug, NEW.journal_id) THEN
          RETURN NULL;
        END IF;
        IF TG_OP <> 'INSERT' THEN
          PERFORM append_user_role_history(OLD.user_id, 'journal_unassigned', OLD.role_slug, OLD.journal_id);
        END IF;
        IF TG_OP <> 'DELETE' THEN
          PERFORM append_user_role_history(NEW.user_id, 'journal_assigned', NEW.role_slug, NEW.journal_id);
        END IF;
        RETURN NULL;
      END;
      $$;

      CREATE TRIGGER user_role_history_changes
        AFTER INSERT OR UPDATE OR DELETE ON user_roles
        FOR EACH ROW EXECUTE FUNCTION record_user_role_history();
      CREATE TRIGGER journal_role_history_changes
        AFTER INSERT OR UPDATE OR DELETE ON journal_memberships
        FOR EACH ROW EXECUTE FUNCTION record_journal_role_history();
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER journal_role_history_changes ON journal_memberships;
      DROP TRIGGER user_role_history_changes ON user_roles;
      DROP FUNCTION record_journal_role_history();
      DROP FUNCTION record_user_role_history();
      DROP FUNCTION append_user_role_history(uuid, text, text, uuid);
      DROP TABLE user_role_history;
    `);
  }
}
