import { BadRequestException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { EntityManager } from 'typeorm';
import { UserRoleHistory } from '../entities/user-role-history.entity';

const PAGE_SIZE = 25;

export async function listRoleHistory(
  em: EntityManager,
  userId: string,
  cursor?: string,
) {
  const query = em
    .getRepository(UserRoleHistory)
    .createQueryBuilder('event')
    .where('event.userId = :userId', { userId })
    .orderBy('event.occurredAt', 'DESC')
    .addOrderBy('event.id', 'DESC')
    .take(PAGE_SIZE + 1);
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,90}$/.test(cursor)) {
      throw new BadRequestException('Invalid role history cursor');
    }
    const [timestamp, id, extra] = Buffer.from(cursor, 'base64url')
      .toString('utf8')
      .split('/');
    const occurredAt = new Date(timestamp);
    if (
      Number.isNaN(occurredAt.getTime()) ||
      occurredAt.toISOString() !== timestamp ||
      !id ||
      !isUUID(id) ||
      extra !== undefined
    ) {
      throw new BadRequestException('Invalid role history cursor');
    }
    query.andWhere('(event.occurredAt, event.id) < (:occurredAt, :id)', {
      occurredAt,
      id,
    });
  }
  const rows = await query.getMany();
  const items = rows.slice(0, PAGE_SIZE);
  const last = items[items.length - 1];
  return {
    items: items.map((event) => ({
      id: event.id,
      occurredAt: event.occurredAt,
      action: event.action,
      roleSlug: event.roleSlug,
      actorId: event.actorId,
      actorName: event.actorName,
      source: event.source,
      journalId: event.journalId,
      journalSlug: event.journalSlug,
    })),
    nextCursor:
      rows.length > PAGE_SIZE
        ? Buffer.from(`${last.occurredAt.toISOString()}/${last.id}`).toString(
            'base64url',
          )
        : null,
  };
}
