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
