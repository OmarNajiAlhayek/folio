import { MigrationInterface, QueryRunner } from 'typeorm';
import { profileSlugCandidate } from '../../users/profile-slug';

type UserNameRow = {
  id: string;
  display_name: string;
};

export class AddResearcherProfileSlugs1785400000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      'ALTER TABLE users ADD COLUMN profile_slug varchar(120)',
    );

    const users = (await runner.query(
      'SELECT id, display_name FROM users ORDER BY id ASC',
    )) as UserNameRow[];
    const assigned = new Set<string>();

    for (const user of users) {
      let suffix = 1;
      let slug = profileSlugCandidate(user.display_name, suffix);
      while (assigned.has(slug)) {
        suffix += 1;
        slug = profileSlugCandidate(user.display_name, suffix);
      }
      assigned.add(slug);
      await runner.query('UPDATE users SET profile_slug = $1 WHERE id = $2', [
        slug,
        user.id,
      ]);
    }

    await runner.query(
      'ALTER TABLE users ALTER COLUMN profile_slug SET NOT NULL',
    );
    await runner.query(
      'CREATE UNIQUE INDEX uq_users_profile_slug ON users (profile_slug)',
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP INDEX uq_users_profile_slug');
    await runner.query('ALTER TABLE users DROP COLUMN profile_slug');
  }
}
