/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource, Repository } from 'typeorm';
import { AuditLog } from '../entities/audit-log.entity';
import { AuditLogService, type AuditEntry } from './audit-log.service';

function makeEntry(overrides: Partial<AuditEntry> = {}): AuditEntry {
  return {
    userId: 'user-1',
    userEmail: 'a@test.dev',
    userRoles: ['author'],
    method: 'POST',
    routePattern: '/api/v1/submissions',
    path: '/api/v1/submissions',
    statusCode: 201,
    ipAddress: '127.0.0.1',
    userAgent: 'jest',
    requestBody: null,
    params: null,
    durationMs: 50,
    error: null,
    ...overrides,
  };
}

function makeConfig(retentionDays = '90'): ConfigService {
  return {
    get: jest.fn((_key: string, fallback?: string) =>
      _key === 'AUDIT_RETENTION_DAYS' ? retentionDays : fallback,
    ),
  } as unknown as ConfigService;
}

function makeService(
  insertFn: jest.Mock,
  options: {
    retentionDays?: string;
    repo?: Partial<Repository<AuditLog>>;
  } = {},
) {
  const repo = {
    insert: insertFn,
    delete: jest.fn(),
    createQueryBuilder: jest.fn(),
    ...options.repo,
  } as unknown as Repository<AuditLog>;
  const ds = {
    getRepository: jest.fn(() => repo),
  } as unknown as DataSource;
  return {
    service: new AuditLogService(ds, makeConfig(options.retentionDays ?? '90')),
    repo,
    ds,
  };
}

describe('AuditLogService.record', () => {
  it('inserts an audit row on success', async () => {
    const insert = jest.fn().mockResolvedValue(undefined);
    const { service: svc } = makeService(insert);

    await svc.record(makeEntry());

    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        method: 'POST',
        statusCode: 201,
        occurredAt: expect.any(Date),
      }),
    );
  });

  it('swallows insert errors and never re-throws', async () => {
    const insert = jest.fn().mockRejectedValue(new Error('db down'));
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const { service: svc } = makeService(insert);

    await expect(svc.record(makeEntry())).resolves.toBeUndefined();
  });

  it('logs the error message when insert fails', async () => {
    const insert = jest.fn().mockRejectedValue(new Error('connection refused'));
    const errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const { service: svc } = makeService(insert);

    await svc.record(makeEntry());

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('connection refused'),
    );
  });
});

describe('AuditLogService.purgeOlderThanRetention', () => {
  it('returns 0 when retention is disabled', async () => {
    const insert = jest.fn();
    const { service: svc } = makeService(insert, { retentionDays: '0' });

    await expect(svc.purgeOlderThanRetention()).resolves.toBe(0);
  });

  it('deletes rows older than the retention cutoff in batches', async () => {
    const insert = jest.fn();
    const deleteFn = jest.fn().mockResolvedValue({ affected: 2 });
    const where = jest.fn().mockReturnThis();
    const qb = {
      select: jest.fn().mockReturnThis(),
      where,
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([{ id: 'al-1' }, { id: 'al-2' }]),
    };
    const createQueryBuilder = jest.fn().mockReturnValue(qb);
    const { service: svc } = makeService(insert, {
      repo: {
        delete: deleteFn,
        createQueryBuilder,
      },
    });

    await expect(svc.purgeOlderThanRetention()).resolves.toBe(2);

    expect(createQueryBuilder).toHaveBeenCalledWith('al');
    expect(deleteFn).toHaveBeenCalledWith(['al-1', 'al-2']);
    expect(where).toHaveBeenCalledWith('al.occurredAt < :cutoff', {
      cutoff: expect.any(Date),
    });
  });
});

describe('AuditLogService.findHandovers', () => {
  it('returns paginated handover records mapped with journal and actor details', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ total: '1' }])
      .mockResolvedValueOnce([
        {
          id: '7',
          recorded_at: new Date('2026-11-29T18:00:00.000Z'),
          journal_id: 'j-1',
          journal_slug: 'econj',
          journal_title_en: 'Economics',
          journal_title_ar: 'الاقتصاد',
          actor_id: 'sys-1',
          actor_display_name: 'System Admin',
          actor_email: 'system@folio.local',
          previous_manager_id: 'jm-1',
          previous_manager_display_name: 'Old Manager',
          previous_manager_email: 'old@folio.local',
          new_manager_id: 'jm-2',
          new_manager_display_name: 'New Manager',
          new_manager_email: 'new@folio.local',
        },
      ]);
    const ds = {
      getRepository: jest.fn(),
      query,
    } as unknown as DataSource;
    const svc = new AuditLogService(ds, makeConfig('90'));

    const result = await svc.findHandovers({
      journalSlug: 'econj',
      page: 1,
      limit: 10,
    });

    expect(result).toEqual({
      total: 1,
      page: 1,
      limit: 10,
      items: [
        {
          id: '7',
          recordedAt: '2026-11-29T18:00:00.000Z',
          journal: {
            id: 'j-1',
            slug: 'econj',
            titleEn: 'Economics',
            titleAr: 'الاقتصاد',
          },
          actor: {
            id: 'sys-1',
            displayName: 'System Admin',
            email: 'system@folio.local',
          },
          previousManager: {
            id: 'jm-1',
            displayName: 'Old Manager',
            email: 'old@folio.local',
          },
          newManager: {
            id: 'jm-2',
            displayName: 'New Manager',
            email: 'new@folio.local',
          },
        },
      ],
    });
    expect(query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('WHERE j.slug = $1'),
      ['econj'],
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('LIMIT $2 OFFSET $3'),
      ['econj', 10, 0],
    );
  });

  it('returns empty items without issuing detail query when count is zero', async () => {
    const query = jest.fn().mockResolvedValueOnce([{ total: '0' }]);
    const ds = {
      getRepository: jest.fn(),
      query,
    } as unknown as DataSource;
    const svc = new AuditLogService(ds, makeConfig('90'));

    const result = await svc.findHandovers({ page: 2, limit: 20 });
    expect(result).toEqual({ items: [], total: 0, page: 2, limit: 20 });
    expect(query).toHaveBeenCalledTimes(1);
  });
});
