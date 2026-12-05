import { EntityManager } from 'typeorm';
import type { RoleHistorySource } from '../entities/user-role-history.entity';

export async function setRoleHistoryContext(
  em: EntityManager,
  source: RoleHistorySource,
  actorId?: string,
): Promise<void> {
  // Transaction-local settings follow the write even on a pooled connection.
  await em.query(
    "SELECT set_config('folio.role_history_source', $1, true), set_config('folio.role_history_actor', $2, true)",
    [source, actorId ?? ''],
  );
}

export async function lockRoleHistoryUsers(
  em: EntityManager,
  userIds: string[],
): Promise<void> {
  if (!userIds.length) return;
  await em.query(
    'SELECT 1 FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE',
    [userIds],
  );
}
