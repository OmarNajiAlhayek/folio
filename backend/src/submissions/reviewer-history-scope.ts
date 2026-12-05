import type { RequestUser } from '../common/types/request-user';

/**
 * Scope queries before counting or paging assignments. Match the submission
 * access rules for drafts, submitting authors, and contributor email addresses.
 * The caller resolves the editorial seat before choosing journal-wide scope.
 */
export function reviewerHistoryScope(
  journalId: string,
  user: RequestUser,
  journalWide: boolean,
) {
  return {
    parameters: [journalId, user.sub, user.email?.trim().toLowerCase() || null],
    where(first: number) {
      const journal = `$${first}`;
      const actor = `$${first + 1}`;
      const email = `$${first + 2}`;
      return `s.journal_id = ${journal}
        AND s.status <> 'draft'
        AND s.author_id <> ${actor}
        AND (${email}::text IS NULL OR NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(s.contributors) = 'array' THEN s.contributors END
          ) AS contributor(value)
          WHERE lower(regexp_replace(contributor.value->>'email', '^[[:space:]]+|[[:space:]]+$', '', 'g')) = ${email}
        ))
        ${
          journalWide
            ? ''
            : `AND EXISTS (
          SELECT 1 FROM section_editor_assignments se
          WHERE se.submission_id = s.id AND se.section_editor_id = ${actor}
        )`
        }`;
    },
  };
}

export type ReviewerHistoryScope = ReturnType<typeof reviewerHistoryScope>;
