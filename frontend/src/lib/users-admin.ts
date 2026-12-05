export const journalInvitationRoles = [
  'editor',
  'journal_manager',
  'section_editor',
  'reviewer',
  'copyeditor',
] as const;
export type JournalInvitationRole = (typeof journalInvitationRoles)[number];

export type AdminUserPendingInvitationJournal = {
  slug: string;
  titleEn: string;
  titleAr: string;
};

export type AdminUserPendingInvitation = {
  id: string;
  roleSlug: string;
  journal: AdminUserPendingInvitationJournal | null;
};

export type JournalInvitationRecord = AdminUserPendingInvitation & {
  status: 'invited' | 'accepted' | 'declined' | 'cancelled' | 'expired';
  cancellationReason: 'position_filled' | 'withdrawn' | null;
  createdAt: string;
  resolvedAt: string | null;
};

export type AdminUserRow = {
  id: string;
  profileSlug: string;
  email: string;
  displayName: string;
  affiliation: string | null;
  willingToReview: boolean;
  roleSlugs: string[];
  journalAssignments: {
    roleSlug: string;
    journal: AdminUserPendingInvitationJournal;
  }[];
  pendingRoleInvitations: AdminUserPendingInvitation[];
  invitationHistory?: JournalInvitationRecord[];
};

export type UserRoleHistoryEvent = {
  id: string;
  occurredAt: string;
  action:
    | 'role_granted'
    | 'role_revoked'
    | 'journal_assigned'
    | 'journal_unassigned';
  roleSlug: string;
  actorId: string | null;
  actorName: string | null;
  source: 'system' | 'admin' | 'invitation' | 'seed';
  journalId: string | null;
  journalSlug: string | null;
};

export type UserRoleHistoryPage = {
  items: UserRoleHistoryEvent[];
  nextCursor: string | null;
};

export type AdminUserListResult = {
  items: AdminUserRow[];
  total: number;
};

export function hasPendingInvite(row: AdminUserRow, roleSlug: string): boolean {
  return row.pendingRoleInvitations.some((p) => p.roleSlug === roleSlug);
}

export function hasRole(row: AdminUserRow, roleSlug: string): boolean {
  return row.roleSlugs.includes(roleSlug);
}
