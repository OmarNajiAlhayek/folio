export const ADMIN_EMAIL_TEMPLATE_KEYS = [
  'reviewer-invited',
  'reminder-due',
  'copyedit-assigned',
  'copyedit-queries-sent',
  'copyedit-author-ready',
  'submission-submitted',
  'submission-decision',
  'submission-under-review',
  'review-submitted',
  'review-invitation-accepted',
  'review-invitation-declined',
  'submission-published',
  'role-invitation',
  'role-removed',
] as const;

export type AdminEmailTemplateKey = (typeof ADMIN_EMAIL_TEMPLATE_KEYS)[number];

export type AdminEmailTemplateDraft = {
  subjectTemplate: string;
  htmlBody: string;
  textBody: string;
};

export function isAdminEmailTemplateKey(
  key: string,
): key is AdminEmailTemplateKey {
  return ADMIN_EMAIL_TEMPLATE_KEYS.some((allowedKey) => allowedKey === key);
}
