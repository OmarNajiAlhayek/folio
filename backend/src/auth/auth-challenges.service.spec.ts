import { HttpException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { FindOperator } from 'typeorm';
import { AuthChallenge } from '../entities/auth-challenge.entity';
import { AuthChallengesService } from './auth-challenges.service';
import { hashAuthSecret } from './auth-challenge-secret.util';

describe('AuthChallengesService', () => {
  let service: AuthChallengesService;
  const rows: AuthChallenge[] = [];
  let idCounter = 0;

  function matchesWhere(row: AuthChallenge, where: Record<string, unknown>) {
    return Object.entries(where).every(([key, value]) => {
      const cell = row[key as keyof AuthChallenge];
      if (value instanceof FindOperator) {
        if (value.type === 'isNull') return cell == null;
        if (value.type === 'moreThan' && cell instanceof Date) {
          return cell > (value.value as Date);
        }
      }
      return cell === value;
    });
  }

  const repo = {
    create: jest.fn((partial: Partial<AuthChallenge>) => ({
      id: `challenge-${++idCounter}`,
      attemptCount: 0,
      consumedAt: null,
      createdAt: new Date(),
      ...partial,
    })),
    save: jest.fn((row: AuthChallenge) => {
      const idx = rows.findIndex((r) => r.id === row.id);
      if (idx >= 0) rows[idx] = { ...row };
      else rows.push({ ...row });
      return Promise.resolve(row);
    }),
    findOne: jest.fn(
      (opts: {
        where: Record<string, unknown>;
        order?: Record<string, string>;
      }) => {
        const matches = rows.filter((row) => matchesWhere(row, opts.where));
        if (opts.order?.createdAt === 'DESC') {
          matches.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        }
        return Promise.resolve(matches[0] ?? null);
      },
    ),
    update: jest.fn(
      (where: Record<string, unknown>, patch: Partial<AuthChallenge>) => {
        const matches = rows.filter((row) => matchesWhere(row, where));
        matches.forEach((row) => Object.assign(row, patch));
        return Promise.resolve({ affected: matches.length });
      },
    ),
    count: jest.fn(() => Promise.resolve(0)),
  };

  const config = {
    get: (key: string, fallback?: string) => {
      const map: Record<string, string> = {
        AUTH_OTP_TTL_MS: '900000',
        AUTH_OTP_MAX_ATTEMPTS: '5',
        AUTH_OTP_RESEND_COOLDOWN_MS: '0',
        AUTH_OTP_MAX_SENDS_PER_HOUR: '5',
        AUTH_RESET_TTL_MS: '3600000',
      };
      return map[key] ?? fallback;
    },
  };

  beforeEach(async () => {
    rows.length = 0;
    idCounter = 0;
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthChallengesService,
        { provide: getRepositoryToken(AuthChallenge), useValue: repo },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();
    service = module.get(AuthChallengesService);
  });

  it('creates email verification OTP with hashed secret', async () => {
    const created = await service.createEmailVerificationOtp('user-1');
    expect(created.otpCode).toMatch(/^\d{6}$/);
    const stored = rows.find((r) => r.id === created.challengeId);
    expect(stored?.secretHash).toBe(hashAuthSecret(created.otpCode));
    expect(stored?.purpose).toBe('email_verification');
  });

  it('verifies correct OTP and marks challenge consumed', async () => {
    const created = await service.createEmailVerificationOtp('user-1');
    await service.verifyOtp('user-1', created.otpCode);
    const stored = rows.find((r) => r.id === created.challengeId);
    expect(stored?.consumedAt).not.toBeNull();
  });

  it('rejects wrong OTP and increments attempts', async () => {
    const created = await service.createEmailVerificationOtp('user-1');
    await expect(service.verifyOtp('user-1', '000000')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const stored = rows.find((r) => r.id === created.challengeId);
    expect(stored?.attemptCount).toBe(1);
  });

  it('consumes password reset token once', async () => {
    const created = await service.createPasswordResetToken('user-1');
    if (!created) throw new Error('Expected a reset token');
    const userId = await service.validateResetToken(created.resetToken);
    await service.consumeResetToken(created.resetToken, userId);
    await expect(
      service.consumeResetToken(created.resetToken, userId),
    ).rejects.toBeInstanceOf(HttpException);
  });
});
