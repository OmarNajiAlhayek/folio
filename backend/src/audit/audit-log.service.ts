import { generateEntityId } from '@folio/shared';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type QueryDeepPartialEntity } from 'typeorm';
import type { AuditActionType, AuditResourceType } from './audit-action';
import { AuditLog } from '../entities/audit-log.entity';

export type AuditEntry = {
  userId: string | null;
  userEmail: string | null;
  userRoles: string[] | null;
  method: string;
  routePattern: string | null;
  path: string;
  statusCode: number | null;
  ipAddress: string | null;
  userAgent: string | null;
  requestBody: Record<string, unknown> | null;
  params: Record<string, unknown> | null;
  durationMs: number | null;
  error: string | null;
  actionType: AuditActionType | null;
  resourceType: AuditResourceType | null;
  resourceId: string | null;
};

export type AuditLogQuery = {
  userId?: string;
  startDate?: string;
  endDate?: string;
  method?: string;
  routePattern?: string;
  actionType?: string;
  resourceType?: string;
  resourceId?: string;
  page?: number;
  limit?: number;
};

export type HandoverAuditQuery = {
  journalSlug?: string;
  page?: number;
  limit?: number;
};

export type HandoverAuditActor = {
  id: string;
  displayName: string | null;
  email: string | null;
};

export type HandoverAuditRow = {
  id: string;
  recordedAt: string;
  journal: {
    id: string;
    slug: string;
    titleEn: string;
    titleAr: string;
  };
  actor: HandoverAuditActor;
  previousManager: HandoverAuditActor | null;
  newManager: HandoverAuditActor;
};

type RawHandoverRow = {
  id: string;
  recorded_at: Date | string;
  journal_id: string;
  journal_slug: string;
  journal_title_en: string;
  journal_title_ar: string;
  actor_id: string;
  actor_display_name: string | null;
  actor_email: string | null;
  previous_manager_id: string | null;
  previous_manager_display_name: string | null;
  previous_manager_email: string | null;
  new_manager_id: string;
  new_manager_display_name: string | null;
  new_manager_email: string | null;
};

const DEFAULT_AUDIT_RETENTION_DAYS = 90;
const AUDIT_PURGE_BATCH_SIZE = 1000;

@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name);
  private readonly retentionDays: number;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    config: ConfigService,
  ) {
    const raw = config.get<string>(
      'AUDIT_RETENTION_DAYS',
      String(DEFAULT_AUDIT_RETENTION_DAYS),
    );
    const parsed = parseInt(raw, 10);
    this.retentionDays = Number.isFinite(parsed)
      ? parsed
      : DEFAULT_AUDIT_RETENTION_DAYS;
  }

  async record(entry: AuditEntry): Promise<void> {
    try {
      await this.dataSource.getRepository(AuditLog).insert({
        id: generateEntityId(),
        ...entry,
        occurredAt: new Date(),
      } as QueryDeepPartialEntity<AuditLog>);
    } catch (err) {
      this.logger.error(
        `audit.record failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async findAll(query: AuditLogQuery): Promise<{
    items: AuditLog[];
    total: number;
    page: number;
    limit: number;
  }> {
    const limit = Math.min(query.limit ?? 20, 100);
    const page = Math.max(query.page ?? 1, 1);

    const qb = this.dataSource
      .getRepository(AuditLog)
      .createQueryBuilder('al')
      .orderBy('al.occurredAt', 'DESC');

    if (query.userId) {
      qb.andWhere('al.userId = :userId', { userId: query.userId });
    }
    if (query.startDate) {
      qb.andWhere('al.occurredAt >= :startDate', {
        startDate: new Date(query.startDate),
      });
    }
    if (query.endDate) {
      qb.andWhere('al.occurredAt <= :endDate', {
        endDate: new Date(query.endDate),
      });
    }
    if (query.method) {
      qb.andWhere('al.method = :method', {
        method: query.method.toUpperCase(),
      });
    }
    if (query.routePattern) {
      qb.andWhere('al.routePattern = :routePattern', {
        routePattern: query.routePattern,
      });
    }
    if (query.actionType) {
      qb.andWhere('al.actionType = :actionType', {
        actionType: query.actionType,
      });
    }
    if (query.resourceType) {
      qb.andWhere('al.resourceType = :resourceType', {
        resourceType: query.resourceType,
      });
    }
    if (query.resourceId) {
      qb.andWhere('al.resourceId = :resourceId', {
        resourceId: query.resourceId,
      });
    }

    qb.skip((page - 1) * limit).take(limit);

    const [items, total] = await qb.getManyAndCount();
    return { items, total, page, limit };
  }

  /**
   * Durable, append-only history of journal-manager appointments and handovers
   * stored in `journal_manager_handovers`.
   */
  async findHandovers(query: HandoverAuditQuery): Promise<{
    items: HandoverAuditRow[];
    total: number;
    page: number;
    limit: number;
  }> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const page = Math.max(query.page ?? 1, 1);
    const offset = (page - 1) * limit;
    const slug = query.journalSlug?.trim() || null;

    const params: unknown[] = [];
    const whereClause = slug ? 'WHERE j.slug = $1' : '';
    if (slug) params.push(slug);

    const countRows = await this.dataSource.query<Array<{ total: string }>>(
      `SELECT COUNT(*)::text AS total
       FROM journal_manager_handovers h
       JOIN journals j ON j.id = h.journal_id
       ${whereClause}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);
    if (total === 0) {
      return { items: [], total: 0, page, limit };
    }

    const limitParam = params.length + 1;
    const offsetParam = params.length + 2;
    const rows = await this.dataSource.query<RawHandoverRow[]>(
      `SELECT
         h.id::text AS id,
         h.recorded_at,
         j.id AS journal_id,
         j.slug AS journal_slug,
         j.title_en AS journal_title_en,
         j.title_ar AS journal_title_ar,
         h.actor_id,
         actor.display_name AS actor_display_name,
         actor.email AS actor_email,
         h.previous_manager_id,
         prev.display_name AS previous_manager_display_name,
         prev.email AS previous_manager_email,
         h.new_manager_id,
         next_mgr.display_name AS new_manager_display_name,
         next_mgr.email AS new_manager_email
       FROM journal_manager_handovers h
       JOIN journals j ON j.id = h.journal_id
       LEFT JOIN users actor ON actor.id = h.actor_id
       LEFT JOIN users prev ON prev.id = h.previous_manager_id
       LEFT JOIN users next_mgr ON next_mgr.id = h.new_manager_id
       ${whereClause}
       ORDER BY h.recorded_at DESC, h.id DESC
       LIMIT $${limitParam} OFFSET $${offsetParam}`,
      [...params, limit, offset],
    );

    const items: HandoverAuditRow[] = rows.map((row) => ({
      id: row.id,
      recordedAt:
        row.recorded_at instanceof Date
          ? row.recorded_at.toISOString()
          : String(row.recorded_at),
      journal: {
        id: row.journal_id,
        slug: row.journal_slug,
        titleEn: row.journal_title_en,
        titleAr: row.journal_title_ar,
      },
      actor: {
        id: row.actor_id,
        displayName: row.actor_display_name,
        email: row.actor_email,
      },
      previousManager: row.previous_manager_id
        ? {
            id: row.previous_manager_id,
            displayName: row.previous_manager_display_name,
            email: row.previous_manager_email,
          }
        : null,
      newManager: {
        id: row.new_manager_id,
        displayName: row.new_manager_display_name,
        email: row.new_manager_email,
      },
    }));

    return { items, total, page, limit };
  }

  /** Delete rows older than AUDIT_RETENTION_DAYS. Set retention to 0 to disable. */
  async purgeOlderThanRetention(): Promise<number> {
    if (this.retentionDays <= 0) {
      return 0;
    }

    const cutoff = new Date();
    cutoff.setUTCDate(cutoff.getUTCDate() - this.retentionDays);

    const repo = this.dataSource.getRepository(AuditLog);
    let totalDeleted = 0;

    while (true) {
      const stale = await repo
        .createQueryBuilder('al')
        .select('al.id')
        .where('al.occurredAt < :cutoff', { cutoff })
        .orderBy('al.occurredAt', 'ASC')
        .limit(AUDIT_PURGE_BATCH_SIZE)
        .getMany();

      if (stale.length === 0) {
        break;
      }

      const result = await repo.delete(stale.map((row) => row.id));
      totalDeleted += result.affected ?? stale.length;

      if (stale.length < AUDIT_PURGE_BATCH_SIZE) {
        break;
      }
    }

    if (totalDeleted > 0) {
      this.logger.log(
        `Purged ${totalDeleted} audit log row(s) older than ${this.retentionDays} day(s)`,
      );
    }

    return totalDeleted;
  }

  @Cron('0 3 * * *')
  async purgeOlderThanRetentionScheduled(): Promise<void> {
    await this.purgeOlderThanRetention();
  }
}
