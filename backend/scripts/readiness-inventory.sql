-- Run against a restored Folio application database before changing appointments.
-- Keep the snapshot together so each result describes the same database state.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

-- Account capabilities without a matching journal seat need individual review.
SELECT ur.user_id, r.slug AS role_without_seat
FROM user_roles ur
JOIN roles r ON r.id = ur.role_id
WHERE r.slug IN ('editor', 'journal_manager', 'section_editor', 'reviewer', 'copyeditor')
  AND NOT EXISTS (
    SELECT 1 FROM journal_memberships m
    WHERE m.user_id = ur.user_id AND m.role_slug = r.slug
  )
ORDER BY r.slug, ur.user_id;

SELECT m.journal_id, m.user_id, m.role_slug AS seat_without_role
FROM journal_memberships m
WHERE NOT EXISTS (
  SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
  WHERE ur.user_id = m.user_id AND r.slug = m.role_slug
)
ORDER BY m.journal_id, m.role_slug, m.user_id;

-- Show vacancies and duplicate leadership seats separately for each active journal.
SELECT j.slug, seat.role_slug, count(m.user_id) AS holders
FROM journals j
CROSS JOIN (VALUES ('editor'), ('journal_manager')) seat(role_slug)
LEFT JOIN journal_memberships m ON m.journal_id = j.id AND m.role_slug = seat.role_slug
WHERE j.is_active
GROUP BY j.slug, seat.role_slug
HAVING count(m.user_id) <> 1
ORDER BY j.slug, seat.role_slug;

SELECT id AS pending_legacy_invitation, invitee_user_id, invited_by_user_id, created_at
FROM role_invitations WHERE status = 'invited'
ORDER BY created_at, id;

SELECT submission_id, reviewer_id, round, count(*) AS non_declined_assignments
FROM review_assignments WHERE status <> 'declined'
GROUP BY submission_id, reviewer_id, round HAVING count(*) > 1
ORDER BY submission_id, reviewer_id, round;

-- Cardinality identifies ambiguous backfills. Only a file/approval audit can
-- establish that a single candidate has the right bytes and was approved.
SELECT s.id, count(f.id) AS public_manuscripts
FROM submissions s
LEFT JOIN submission_files f ON f.submission_id = s.id AND f.is_public
  AND f.kind IN ('manuscript', 'manuscript_constructor')
WHERE s.status = 'published'
GROUP BY s.id HAVING count(f.id) <> 1
ORDER BY s.id;

COMMIT;
