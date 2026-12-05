import { describe, expect, it } from 'vitest';
import { PERMISSION_SLUGS } from '@/lib/permissions';
import {
  isNavActive,
  NAV_ITEMS,
  visibleNavItems,
  type NavLabelKey,
} from './nav-items';

function labels(perms: string[], signedIn = true): NavLabelKey[] {
  return visibleNavItems({ signedIn, perms: new Set(perms) }).map(
    (item) => item.labelKey,
  );
}

const ALL_PERMISSIONS = Object.values(PERMISSION_SLUGS);

describe('visibleNavItems', () => {
  it('shows only public links when signed out', () => {
    expect(labels([], false)).toEqual([
      'publications',
      'journals',
      'userGuide',
    ]);
  });

  it('ignores permissions when signed out', () => {
    expect(labels(ALL_PERMISSIONS, false)).toEqual([
      'publications',
      'journals',
      'userGuide',
    ]);
  });

  it('shows the author set for a plain author', () => {
    expect(labels([PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN])).toEqual([
      'publications',
      'journals',
      'userGuide',
      'dashboard',
      'profile',
      'submissions',
    ]);
  });

  it('shows reviewer links without author links', () => {
    expect(labels([PERMISSION_SLUGS.ASSIGNMENT_VIEW_OWN])).toEqual([
      'publications',
      'journals',
      'userGuide',
      'dashboard',
      'profile',
      'myReviews',
    ]);
  });

  it('shows every link for a user holding all permissions', () => {
    expect(labels(ALL_PERMISSIONS)).toHaveLength(NAV_ITEMS.length);
  });

  it('shows the editor queue and reviewer history independently of search curation', () => {
    expect(labels([PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE])).toEqual([
      'publications',
      'journals',
      'userGuide',
      'dashboard',
      'profile',
      'editor',
      'reviewers',
    ]);
    const curationOnly = labels([PERMISSION_SLUGS.SEARCH_CURATE]);
    expect(curationOnly).toContain('searchCuration');
    expect(curationOnly).not.toContain('editor');
    expect(curationOnly).not.toContain('reviewers');
  });

  it('shows journal details to an editor-in-chief without the other admin links', () => {
    expect(
      labels([
        PERMISSION_SLUGS.SUBMISSION_VIEW_EDITOR_QUEUE,
        PERMISSION_SLUGS.SEARCH_CURATE,
        PERMISSION_SLUGS.JOURNAL_EDIT_METADATA,
        PERMISSION_SLUGS.JOURNAL_EDIT_ISSN,
      ]),
    ).toEqual([
      'publications',
      'journals',
      'userGuide',
      'dashboard',
      'profile',
      'editor',
      'reviewers',
      'journalSettings',
      'searchCuration',
    ]);
  });

  it('shows journal settings with ISSN edit permission alone', () => {
    expect(labels([PERMISSION_SLUGS.JOURNAL_EDIT_ISSN])).toContain(
      'journalSettings',
    );
  });

  it('keeps admin routes last so they collapse into the overflow menu first', () => {
    const adminKeys: NavLabelKey[] = [
      'journalSettings',
      'users',
      'emailSettings',
      'auditLog',
      'searchCuration',
    ];
    const order = NAV_ITEMS.map((item) => item.labelKey);
    const firstAdminIndex = Math.min(
      ...adminKeys.map((key) => order.indexOf(key)),
    );
    const lastNonAdminIndex = Math.max(
      ...order
        .map((key, index) => (adminKeys.includes(key) ? -1 : index))
        .filter((index) => index >= 0),
    );
    expect(firstAdminIndex).toBeGreaterThan(lastNonAdminIndex);
  });

  it('has a unique href per item', () => {
    const hrefs = NAV_ITEMS.map((item) => item.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe('isNavActive', () => {
  it('matches exact routes only on the route itself', () => {
    expect(isNavActive('/editor', '/editor', 'exact')).toBe(true);
    expect(isNavActive('/editor/42', '/editor', 'exact')).toBe(false);
  });

  it('matches prefix routes on child routes', () => {
    expect(isNavActive('/submissions', '/submissions', 'prefix')).toBe(true);
    expect(isNavActive('/submissions/42', '/submissions', 'prefix')).toBe(true);
  });

  it('does not treat a sibling route as a prefix match', () => {
    expect(isNavActive('/submissions-archive', '/submissions', 'prefix')).toBe(
      false,
    );
  });

  it('treats the empty pathname as root', () => {
    expect(isNavActive('', '/', 'exact')).toBe(true);
  });
});
