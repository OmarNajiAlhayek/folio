import { hashPassword, verifyPassword } from '../auth/password-hash.util';
import type { User } from '../entities/user.entity';
import { ensureUser } from './accounts';
import type { SeedContext } from './context';

describe('ensureUser password handling', () => {
  const definition = {
    email: 'demo@folio.test',
    password: 'SeededPassword123!',
    displayName: 'Demo User',
    roleSlugs: ['reviewer'],
  };

  function existingUser(passwordHash: string | null) {
    const user = {
      id: 'demo-user',
      passwordHash,
      displayName: definition.displayName,
      preferredLocale: 'en',
    } as User;
    const updatePasswordHash = jest.fn().mockResolvedValue(true);
    const usersService = {
      findByEmail: jest.fn().mockResolvedValue(user),
      updatePasswordHash,
      markEmailVerified: jest.fn(),
    } as unknown as SeedContext['usersService'];
    const rbacService = {
      assignSeedRoles: jest.fn(),
    } as unknown as SeedContext['rbacService'];
    return { user, usersService, rbacService, updatePasswordHash };
  }

  it('restores the seeded password when the stored hash is unsupported', async () => {
    const legacyHash = '$legacy$hash';
    const { user, usersService, rbacService, updatePasswordHash } =
      existingUser(legacyHash);

    await ensureUser(usersService, rbacService, definition);

    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(updatePasswordHash).toHaveBeenCalledWith(
      user.id,
      user.passwordHash,
      legacyHash,
    );
    await expect(
      verifyPassword(definition.password, user.passwordHash!),
    ).resolves.toBe(true);
    await expect(
      verifyPassword('wrong-password', user.passwordHash!),
    ).resolves.toBe(false);
  });

  it('preserves a password changed since the account was seeded', async () => {
    const { usersService, rbacService, updatePasswordHash } = existingUser(
      await hashPassword('ChangedPassword456!'),
    );

    await ensureUser(usersService, rbacService, definition);

    expect(updatePasswordHash).not.toHaveBeenCalled();
  });

  it('preserves passwordless accounts', async () => {
    const { usersService, rbacService, updatePasswordHash } =
      existingUser(null);

    await ensureUser(usersService, rbacService, definition);

    expect(updatePasswordHash).not.toHaveBeenCalled();
  });
});
