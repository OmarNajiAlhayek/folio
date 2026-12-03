import { canonicalConstructorContentJson } from '@folio/shared/compose/canonical-json';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export async function hashConstructorContent(
  content: unknown,
): Promise<string | null> {
  const canonical = canonicalConstructorContentJson(content);
  if (!canonical) return null;
  const data = new TextEncoder().encode(canonical);
  if (!crypto.subtle) return bytesToHex(sha256(data));
  return bytesToHex(
    new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
  );
}
