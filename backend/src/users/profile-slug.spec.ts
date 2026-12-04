import { profileSlugCandidate } from './profile-slug';

describe('profileSlugCandidate', () => {
  it('creates a normalized human-readable slug', () => {
    expect(profileSlugCandidate('  Ada Lovelace  ', 1)).toBe('ada-lovelace');
  });

  it('preserves readable Arabic names and disambiguates duplicates', () => {
    expect(profileSlugCandidate('أحمد محمد', 1)).toBe('احمد-محمد');
    expect(profileSlugCandidate('أحمد محمد', 2)).toBe('احمد-محمد-2');
  });

  it('uses a stable fallback when a name has no letters or numbers', () => {
    expect(profileSlugCandidate('🌟', 1)).toBe('researcher');
  });
});
