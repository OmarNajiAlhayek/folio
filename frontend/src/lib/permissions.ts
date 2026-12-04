/** Keep aligned with backend `permission-slugs.ts` */
export const PERMISSION_SLUGS = {
  SEARCH_CURATE: 'search.curate',
  SUBMISSION_MANAGE_OWN: 'submission.manage_own',
  SUBMISSION_VIEW_EDITOR_QUEUE: 'submission.view_editor_queue',
  SUBMISSION_CHANGE_STATUS: 'submission.change_status',
  SUBMISSION_ASSIGN_REVIEWER: 'submission.assign_reviewer',
  SUBMISSION_LIST_ASSIGNMENTS: 'submission.list_assignments',
  SUBMISSION_ASSIGN_COPYEDITOR: 'submission.assign_copyeditor',
  SUBMISSION_VIEW_SECTION_QUEUE: 'submission.view_section_queue',
  SUBMISSION_ASSIGN_SECTION_EDITOR: 'submission.assign_section_editor',
  COPYEDIT_VIEW_QUEUE: 'copyedit.view_queue',
  COPYEDIT_SUBMIT_NOTE: 'copyedit.submit_note',
  COPYEDIT_PUBLISH: 'copyedit.publish',
  ASSIGNMENT_VIEW_OWN: 'assignment.view_own',
  REVIEW_SUBMIT: 'review.submit',
  JOURNAL_MANAGE_STAFF: 'journal.manage_staff',
  USERS_MANAGE_ROLES: 'users.manage_roles',
  EMAIL_MANAGE_REMINDERS: 'email.manage_reminders',
  EMAIL_MANAGE_ASSIGNMENT_REMINDERS: 'email.manage_assignment_reminders',
  AUDIT_LOG_VIEW: 'audit_log.view',
  /** Aims and scope and editorial board — scoped manager or editor-in-chief. */
  JOURNAL_EDIT_METADATA: 'journal.edit_metadata',
  /** Print and electronic ISSNs — system manager site-wide, or scoped manager/editor-in-chief. */
  JOURNAL_EDIT_ISSN: 'journal.edit_issn',
  /** Registered titles — journal manager only. */
  JOURNAL_EDIT_TITLES: 'journal.edit_titles',
} as const;

export const ROLE_SLUGS = {
  AUTHOR: 'author',
  EDITOR: 'editor',
  JOURNAL_MANAGER: 'journal_manager',
  SYSTEM_MANAGER: 'system_manager',
  REVIEWER: 'reviewer',
  COPYEDITOR: 'copyeditor',
  SECTION_EDITOR: 'section_editor',
} as const;

/** Global email admin or per-assignment reminder controls on a submission. */
export function canManageAssignmentReminders(
  permissions: Iterable<string>,
): boolean {
  const set = new Set(permissions);
  return (
    set.has(PERMISSION_SLUGS.EMAIL_MANAGE_REMINDERS) ||
    set.has(PERMISSION_SLUGS.EMAIL_MANAGE_ASSIGNMENT_REMINDERS)
  );
}

export function canManageOwnSubmissions(
  permissions: Iterable<string>,
): boolean {
  return [...permissions].includes(PERMISSION_SLUGS.SUBMISSION_MANAGE_OWN);
}

/** Author workspace: own manuscript list and new draft (not the editor queue). */
export function canBrowseAuthorSubmissionsNav(
  permissions: Iterable<string>,
): boolean {
  return canManageOwnSubmissions(permissions);
}

export type MeProfile = {
  id: string;
  profileSlug: string;
  email: string;
  displayName: string;
  affiliation: string | null;
  bio: string | null;
  profilePublic: boolean;
  featuredPublicationIds: string[];
  reviewerProfilePublic: boolean;
  publicReviewAreas: string | null;
  orcid: string | null;
  reviewKeywords: string | null;
  willingToReview: boolean;
  /** Align with backend `PublicUserProfile.reviewerAvailability`. */
  reviewerAvailability?: {
    available: boolean;
    unavailableUntil: string | null;
    note: string | null;
    /** Null is no limit. */
    maxActiveReviews: number | null;
  };
  preferredLocale: string | null;
  discussionEmailsEnabled?: boolean;
  emailVerified: boolean;
  hasPassword: boolean;
  orcidLinked: boolean;
  profileComplete: boolean;
  roles: string[];
  permissions: string[];
};
