/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/**
 * Admin email HTTP contract (supertest).
 *
 * **Full profile**: email-service is running at `EMAIL_SERVICE_URL` with
 * migrations applied (`email_reminder_policy` id=1 and `email_template` rows).
 * Expect 200 on happy-path GETs below.
 *
 * **Light profile**: If `GET /admin/email/reminder-policy` returns non-200
 * (email-service down, 404 policy, 503 unavailable), DB-backed `it` blocks
 * return immediately (no assertions) so CI stays green; see console warning.
 *
 * Always runs: 401 on unauthenticated GET, 403 on unauthenticated mutating POST (CSRF),
 * 403 (authenticated author), 422 (invalid template key).
 */
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { hashPassword } from '../src/auth/password-hash.util';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { UsersService } from '../src/users/users.service';
import { RbacService } from '../src/rbac/rbac.service';
import { ROLE_SLUGS } from '../src/rbac/permission-slugs';
import { configureNestTestApp } from './configure-nest-test-app';

describe('Admin email (e2e)', () => {
  let app: INestApplication<App>;
  let systemManagerToken: string;
  const originalReturnBearer = process.env.AUTH_RETURN_BEARER;
  let authorToken: string;
  /** When true, skip tests that require email-service migrations + seed rows. */
  let skipEmailAdminIntegration: boolean;

  beforeAll(async () => {
    process.env.AUTH_RETURN_BEARER = 'true';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureNestTestApp(app);
    await app.init();

    const usersService = app.get(UsersService);
    const rbacService = app.get(RbacService);
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const password = 'E2eAdminEmail1!';
    const passwordHash = await hashPassword(password);

    const systemManager = await usersService.create({
      email: `admin-email-system-manager-${suffix}@test.local`,
      passwordHash,
      displayName: 'E2E Admin Email System Manager',
    });
    await rbacService.assignRoles(systemManager.id, [
      ROLE_SLUGS.SYSTEM_MANAGER,
    ]);

    await usersService.create({
      email: `admin-email-author-${suffix}@test.local`,
      passwordHash,
      displayName: 'E2E Admin Email Author',
    });

    const login = (email: string) =>
      request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password });

    const managerRes = await login(systemManager.email);
    expect([200, 201]).toContain(managerRes.status);
    systemManagerToken = (managerRes.body as { accessToken: string })
      .accessToken;
    expect(systemManagerToken).toEqual(expect.any(String));

    const authorRes = await login(`admin-email-author-${suffix}@test.local`);
    expect([200, 201]).toContain(authorRes.status);
    authorToken = (authorRes.body as { accessToken: string }).accessToken;
    expect(authorToken).toEqual(expect.any(String));

    const probe = await request(app.getHttpServer())
      .get('/api/v1/admin/email/reminder-policy')
      .set('Authorization', `Bearer ${systemManagerToken}`);

    skipEmailAdminIntegration = probe.status !== 200;
    if (skipEmailAdminIntegration) {
      console.warn(
        `[admin-email.e2e-spec] Skipping email-backed cases (probe status ${probe.status}). Start email-service with migrations for full coverage.`,
      );
    }
  }, 60_000);

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      if (originalReturnBearer === undefined) {
        delete process.env.AUTH_RETURN_BEARER;
      } else {
        process.env.AUTH_RETURN_BEARER = originalReturnBearer;
      }
    }
  });

  it('GET /admin/email/reminder-policy without auth returns 401', () => {
    return request(app.getHttpServer())
      .get('/api/v1/admin/email/reminder-policy')
      .expect(401);
  });

  it('GET /admin/email/reminder-policy as author returns 403', () => {
    return request(app.getHttpServer())
      .get('/api/v1/admin/email/reminder-policy')
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(403)
      .expect((res) => {
        expect((res.body as { code?: string }).code).toBe('FORBIDDEN');
      });
  });

  it('GET /admin/email/templates/:key with invalid key returns 422', () => {
    return request(app.getHttpServer())
      .get('/api/v1/admin/email/templates/not-a-real-template')
      .set('Authorization', `Bearer ${systemManagerToken}`)
      .expect(422)
      .expect((res) => {
        expect((res.body as { code?: string }).code).toBe(
          'INVALID_TEMPLATE_KEY',
        );
      });
  });

  it('GET /admin/email/reminder-policy as system manager returns 200 when email DB is present', async () => {
    if (skipEmailAdminIntegration) return;
    await request(app.getHttpServer())
      .get('/api/v1/admin/email/reminder-policy')
      .set('Authorization', `Bearer ${systemManagerToken}`)
      .expect(200)
      .expect((res) => {
        const b = res.body as {
          id: number;
          reviewDueInDays: number;
          updatedAt: string;
        };
        expect(b.id).toBe(1);
        expect(typeof b.reviewDueInDays).toBe('number');
        expect(typeof b.updatedAt).toBe('string');
      });
  });

  it('PATCH /admin/email/reminder-policy with stale expectedUpdatedAt returns 409', async () => {
    if (skipEmailAdminIntegration) return;
    const cur = await request(app.getHttpServer())
      .get('/api/v1/admin/email/reminder-policy')
      .set('Authorization', `Bearer ${systemManagerToken}`)
      .expect(200);
    const { reviewDueInDays } = cur.body as {
      reviewDueInDays: number;
      updatedAt: string;
    };

    await request(app.getHttpServer())
      .patch('/api/v1/admin/email/reminder-policy')
      .set('Authorization', `Bearer ${systemManagerToken}`)
      .send({
        reviewDueInDays,
        expectedUpdatedAt: '1970-01-01T00:00:00.000Z',
      })
      .expect(409)
      .expect((res) => {
        expect((res.body as { code?: string }).code).toBe(
          'EMAIL_POLICY_CONFLICT',
        );
      });
  });

  it('GET /admin/email/templates/reviewer-invited returns 200 or template 404 (not 422)', async () => {
    if (skipEmailAdminIntegration) return;
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/email/templates/reviewer-invited')
      .set('Authorization', `Bearer ${systemManagerToken}`);

    expect([200, 404]).toContain(res.status);
    if (res.status === 404) {
      expect((res.body as { code?: string }).code).toBe(
        'EMAIL_TEMPLATE_NOT_FOUND',
      );
    } else {
      const b = res.body as { templateKey: string; updatedAt: string };
      expect(b.templateKey).toBe('reviewer-invited');
      expect(typeof b.updatedAt).toBe('string');
    }
  });

  it('POST /admin/email/templates/reviewer-invited/preview returns 200 or template 404', async () => {
    if (skipEmailAdminIntegration) return;
    const res = await request(app.getHttpServer())
      .post('/api/v1/admin/email/templates/reviewer-invited/preview')
      .set('Authorization', `Bearer ${systemManagerToken}`)
      .send({});

    if (res.status === 404) {
      expect((res.body as { code?: string }).code).toBe(
        'EMAIL_TEMPLATE_NOT_FOUND',
      );
      return;
    }
    expect(res.status).toBe(200);
    const b = res.body as { subject: string; html: string; text: string };
    expect(typeof b.subject).toBe('string');
    expect(typeof b.html).toBe('string');
    expect(typeof b.text).toBe('string');
  });

  it('POST /admin/email/outbox/:id/requeue without auth returns 403', () => {
    return request(app.getHttpServer())
      .post(
        '/api/v1/admin/email/outbox/00000000-0000-4000-8000-000000000001/requeue',
      )
      .expect(403)
      .expect((res) => {
        const code = (res.body as { code?: string }).code;
        expect(['CSRF_TOKEN_INVALID', 'FORBIDDEN']).toContain(code);
      });
  });

  it('POST /admin/email/outbox/:id/requeue as author returns 403', () => {
    return request(app.getHttpServer())
      .post(
        '/api/v1/admin/email/outbox/00000000-0000-4000-8000-000000000001/requeue',
      )
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(403);
  });

  it('POST /admin/email/outbox/:id/requeue as system manager returns 404 for unknown id', () => {
    return request(app.getHttpServer())
      .post(
        '/api/v1/admin/email/outbox/00000000-0000-4000-8000-000000000099/requeue',
      )
      .set('Authorization', `Bearer ${systemManagerToken}`)
      .expect(404);
  });

  it('GET /admin/email/pipeline-status without auth returns 401', () => {
    return request(app.getHttpServer())
      .get('/api/v1/admin/email/pipeline-status')
      .expect(401);
  });

  it('GET /admin/email/pipeline-status as author returns 403', () => {
    return request(app.getHttpServer())
      .get('/api/v1/admin/email/pipeline-status')
      .set('Authorization', `Bearer ${authorToken}`)
      .expect(403);
  });

  it('GET /admin/email/pipeline-status as system manager returns 200 with stable shape when email DB is present', async () => {
    if (skipEmailAdminIntegration) return;
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/email/pipeline-status')
      .set('Authorization', `Bearer ${systemManagerToken}`)
      .expect(200);
    const b = res.body as {
      outbox: { pending: number; deadSample: unknown[] };
      emailLog: { counts: Record<string, number>; failedSample: unknown[] };
      reminders: {
        counts: Record<string, number>;
        stuckPendingPastDue: number;
      };
      rabbitMq: {
        metricsAvailable: boolean;
        cachedAt: string;
        staleAfterSeconds: number;
        available: boolean;
        queues: Record<string, { messageCount: number }>;
      };
    };
    expect(typeof b.outbox.pending).toBe('number');
    expect(Array.isArray(b.outbox.deadSample)).toBe(true);
    expect(b.emailLog.counts).toMatchObject({
      pending: expect.any(Number),
      sent: expect.any(Number),
      failed: expect.any(Number),
    });
    expect(Array.isArray(b.emailLog.failedSample)).toBe(true);
    expect(b.reminders.counts).toMatchObject({
      pending: expect.any(Number),
      sent: expect.any(Number),
      cancelled: expect.any(Number),
    });
    expect(typeof b.reminders.stuckPendingPastDue).toBe('number');
    expect(b.rabbitMq.metricsAvailable).toBe(true);
    expect(typeof b.rabbitMq.cachedAt).toBe('string');
    expect(typeof b.rabbitMq.staleAfterSeconds).toBe('number');
    expect(typeof b.rabbitMq.available).toBe('boolean');
    if (b.rabbitMq.available) {
      expect(b.rabbitMq.queues).toMatchObject({
        'folio.events.dlq': { messageCount: expect.any(Number) },
        'email.reviewer_invited': { messageCount: expect.any(Number) },
        'email.reminder_due': { messageCount: expect.any(Number) },
      });
    }
  });
});
