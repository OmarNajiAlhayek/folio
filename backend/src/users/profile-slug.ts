const PROFILE_SLUG_MAX_LENGTH = 120;
const PROFILE_SLUG_BASE_MAX_LENGTH = 100;

export function profileSlugCandidate(
  displayName: string,
  suffix: number,
): string {
  const base =
    displayName
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, PROFILE_SLUG_BASE_MAX_LENGTH)
      .replace(/-+$/g, '') || 'researcher';

  if (suffix === 1) return base;
  const suffixText = `-${suffix}`;
  const truncatedBase = base
    .slice(0, PROFILE_SLUG_MAX_LENGTH - suffixText.length)
    .replace(/-+$/g, '');
  return `${truncatedBase}${suffixText}`;
}
