import { argon2id, hash, verify } from 'argon2';

export function hashPassword(password: string): Promise<string> {
  return hash(password, {
    type: argon2id,
    memoryCost: 19 * 1024,
    timeCost: 2,
    parallelism: 1,
  });
}

export function isArgon2idHash(passwordHash: string): boolean {
  return passwordHash.startsWith('$argon2id$');
}

export async function verifyPassword(
  password: string,
  passwordHash: string,
): Promise<boolean> {
  return isArgon2idHash(passwordHash) && verify(passwordHash, password);
}
