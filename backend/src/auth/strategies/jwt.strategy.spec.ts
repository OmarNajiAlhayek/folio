import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { RevokedTokensService } from '../revoked-tokens.service';
import { JwtStrategy } from './jwt.strategy';
import { RbacService } from '../../rbac/rbac.service';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;
  const revokedTokens = { isRevoked: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        {
          provide: RbacService,
          useValue: {
            getEffectiveForUser: jest.fn().mockResolvedValue(validPayload),
          },
        },
        {
          provide: ConfigService,
          useValue: { getOrThrow: () => 'test-secret' },
        },
        { provide: RevokedTokensService, useValue: revokedTokens },
      ],
    }).compile();
    strategy = module.get(JwtStrategy);
  });

  const validPayload = {
    sub: 'u1',
    email: 'a@b.c',
    jti: 'ok-jti',
    roleSlugs: ['author'],
    permissionSlugs: ['submission.manage_own'],
  };

  it('rejects payload without jti', async () => {
    await expect(
      strategy.validate({ ...validPayload, jti: '' } as never),
    ).rejects.toThrow(UnauthorizedException);
    expect(revokedTokens.isRevoked).not.toHaveBeenCalled();
  });

  it('rejects payload without roleSlugs', async () => {
    await expect(
      strategy.validate({ ...validPayload, roleSlugs: undefined } as never),
    ).rejects.toThrow(UnauthorizedException);
    expect(revokedTokens.isRevoked).not.toHaveBeenCalled();
  });

  it('rejects revoked jti', async () => {
    revokedTokens.isRevoked.mockResolvedValue(true);
    await expect(strategy.validate(validPayload)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('drops obsolete permissions from a still-valid token', async () => {
    revokedTokens.isRevoked.mockResolvedValue(false);
    await expect(
      strategy.validate({
        ...validPayload,
        roleSlugs: ['author', 'journal_manager'],
        permissionSlugs: ['submission.manage_own', 'users.manage_roles'],
      }),
    ).resolves.toEqual({
      sub: 'u1',
      email: 'a@b.c',
      roleSlugs: ['author'],
      permissionSlugs: ['submission.manage_own'],
    });
  });
});
