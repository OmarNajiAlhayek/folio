import type { PublicationCatalogFilters } from '@/lib/public-submissions-query';

export const queryKeys = {
  me: ['auth', 'me'] as const,
  orcidStatus: ['auth', 'orcid', 'status'] as const,
  roleInvitations: (userId?: string) =>
    ['dashboard-role-invitations', userId] as const,
  notificationsUnread: ['notifications', 'unread-count'] as const,
  notifications: (filter: string, cursor?: string) =>
    cursor
      ? (['notifications', 'list', filter, cursor] as const)
      : (['notifications', 'list', filter] as const),
  submissions: (status?: string) =>
    status ? (['submissions', status] as const) : (['submissions'] as const),
  submission: (slug: string) => ['submission', slug] as const,
  submissionDetail: (slug: string) => ['submissionDetail', slug] as const,
  /** Under one prefix so an assignment can invalidate the list and every detail. */
  reviewerDirectory: (slug: string) =>
    ['reviewerDirectory', slug, 'list'] as const,
  reviewerDetail: (slug: string, reviewerId: string) =>
    ['reviewerDirectory', slug, 'detail', reviewerId] as const,
  publicationsCatalog: (filters: PublicationCatalogFilters) =>
    ['publications', 'catalog', filters] as const,
  recentPublications: ['publications', 'recent'] as const,
  publicationDetail: (slug: string) => ['publication', slug] as const,
  publicationRelated: (slug: string) =>
    ['publication', slug, 'related'] as const,
  journals: ['journals'] as const,
  journalOptions: ['journals', 'options'] as const,
  journalRoleHolders: (roleSlug: string) =>
    ['users', 'journal-role-holders', roleSlug] as const,
  userRoleHistory: (profileSlug: string) =>
    ['users', 'role-history', profileSlug] as const,
  /** Staff editing (`GET /journals/editable`); under `journals` so portal invalidation reaches it. */
  editableJournals: ['journals', 'editable'] as const,
  editorialBoard: (slug: string) =>
    ['journals', 'editable', slug, 'editorial-board'] as const,
  journal: (slug: string) => ['journal', slug] as const,
  journalIssue: (slug: string, year: number, number: number) =>
    ['journal', slug, 'issue', year, number] as const,
};
