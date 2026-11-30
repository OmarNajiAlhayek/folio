# Folio: verified gaps and implementation plan

Reviewed: 2026-11-29 (Asia/Damascus).
Baseline: `8623866c3cc8d91cb6e8b5c62ab4b5ef6e4d8881`.
Status: nine-journal demo verified on PostgreSQL. The gap descriptions and task checklists below record the baseline review. Production acceptance remains open.

## Demo implementation and evidence

The owner selected the existing nine-journal demo for this release. The source export and real archive mapping will follow separately.

- Two fixture accounts hold the platform administration role. Neither has an editorial appointment. Each of the nine active journals has one manager and one editor. The inventory found one reviewer awaiting a journal seat, zero seats without roles, and zero duplicate active review assignments.
- A PostgreSQL handover check exercised self-management denial, vacancy prevention, denial to journal managers, and successful replacement. Repeating the same handover preserved all nine seats and produced one append-only record with the previous manager, successor and actor.
- All three published demo submissions have a selected PDF. Public downloads through the frontend matched the SHA-256 in their editor approvals. PDF is the demo format. OJS also supports other galley formats and proofing workflows. [PKP production guide](https://github.com/pkp/pkp-docs/blob/main/learning-ojs/editorial-workflow/en/production.md)
- Journal-targeted invitations check the sponsor's current authority at issuance and acceptance. Newly appointed managers and editors need consent for the target journal. Platform administrators can view durable handovers in the audit screen.
- The English and Arabic homepages returned HTTP 200. Platform-manager login, session refresh and logout passed through the frontend proxy. The backend suite passed 916 tests, frontend type checking passed and four PostgreSQL integration tests verified consent, immediate access after acceptance, handovers and publication integrity.
- Production recovery still requires administrative MFA, account suspension, a minimum-two-active-manager invariant and a server-only emergency command with a one-time credential, mandatory password rotation and audit logging. The owner confirmed these requirements. The demo uses two seeded accounts.
- Versioned publication metadata and retraction notices, exceptional removal governance, real archive import and a timed restore drill remain open. OJS publication versioning is the reference for changes to a published record. [PKP publication guide](https://github.com/pkp/pkp-docs/blob/main/learning-ojs/editorial-workflow/en/publication.md)

## 1. Purpose and limits

Make Folio behave consistently as a university platform hosting multiple journals.
The objective is enforceable institutional rules, reliable workflows, and preserved
scholarly records. It is not feature parity with OJS or a wholesale rewrite.

This document consolidates the gaps identified in the conversation and checks their
premises against the repository. Evidence is static code inspection unless stated
otherwise. A plausible failure path is not a completed runtime reproduction. Absence
from the inspected source does not establish absence from the production environment.

Evidence labels:

- **Confirmed:** the cited implementation directly demonstrates the behavior.
- **Risk:** code permits a plausible failure; reproduce it before declaring the
  exact runtime impact or selecting a fix.
- **Operationally unverified:** deployment evidence is needed.
- **Policy pending:** a proposed product decision, not an established requirement.

Priorities:

- **P1:** administrative authority, confidentiality, record integrity, or launch continuity.
- **P2:** workflow reliability and correctness; may be a launch blocker for the affected feature.
- **P3:** improvement dependent on deployment scale or institutional requirements.

All task checkboxes refer to future work. Prior checks are reported separately in
section 9. Do not mark a task complete from a code change alone: attach its test or
operational evidence and review its acceptance conditions.

## 2. Decisions and their verification

| ID  | Decision                                                                                                                                                 | Basis and verification                                                                                                                                                                                                                | Status                                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| D01 | Separate `system_manager` from journal administration.                                                                                                   | User explicitly distinguishes platform administration from journal leadership. Current `ROLE_SLUGS` has no system-manager role and RBAC assigns platform permissions to journal managers. OJS also distinguishes site administration. | Required direction; exact grants must be recorded before implementation.          |
| D02 | Administrative actors cannot alter their own roles, administrative memberships, suspension, or access status. Personal-profile editing remains separate. | Explicit user requirement; current self-role guard rejects additions only. Invitations accepted by their intended recipient are a separate consent action and need their own policy.                                                  | Required.                                                                         |
| D03 | Journal managers cannot appoint, remove, replace, or transfer journal managers; system managers handle these operations.                                 | Explicit user distinction; current manager-seat transfer violates it.                                                                                                                                                                 | Required.                                                                         |
| D04 | Manage a person's appointment to one journal without modifying appointments elsewhere.                                                                   | Shared user accounts plus journal memberships already exist; global role removal currently conflicts with this operation.                                                                                                             | Required.                                                                         |
| D05 | A system manager does not automatically receive confidential editorial content or publishing authority.                                                  | Least-privilege proposal consistent with separation of administration and editorial work. OJS is a comparison, not evidence that it enforces this exact boundary.                                                                     | Confirmed by owner; separate appointment required.                                              |
| D06 | Protect the last active system manager; define a controlled bootstrap and recovery path.                                                                 | Necessary once D01/D02 are adopted. Existing last-manager counting protects a different global role. Recovery must not become an HTTP privilege bypass.                                                                               | Confirmed by owner; infrastructure staff own emergency CLI recovery.                   |
| D07 | Final publication identifies explicit approved files and metadata.                                                                                       | Current newest-file selection and unchecked null result do not establish approval; PKP describes production files and proof approval separately.                                                                                      | OJS reference selected; demo uses explicit editor-approved PDF.                 |
| D08 | Retraction preserves an identifiable public scholarly record with a linked notice, subject to exceptional removal policy.                                | Current published-only lookup hides retracted articles. COPE describes notices identifying and linking the article.                                                                                                                   | OJS reference selected; institutional exceptional removal and implementation remain open. |
| D09 | Do not silently remove the journal self-citation requirement. Correct its scope and review its enforcement separately.                                   | `docs/styles/damascus-university-journal-v1.md` explicitly records a minimum of two as journal policy. It is not proven to be an accidental AI-generated rule.                                                                        | Existing policy; any replacement requires an explicit institutional decision.     |
| D10 | Apply stated recovery targets rather than invent new ones.                                                                                               | `docs/PRESS-PROFILE.md`, backup section: daily 02:00 backups, RPO 24 hours, RTO under four hours, timed pre-launch recovery drill.                                                                                                    | Documented requirements; execution unverified.                                    |
| D11 | Retain working safeguards and verify extensions against them.                                                                                            | Status compare-and-swap, journal membership checks, explicit response mappers, outbox events, and reviewer capacity locking exist.                                                                                                    | Engineering constraint.                                                           |

Before implementation, resolve terminology conflicts in `docs/PRESS-PROFILE.md`:
it describes both a “Journal Manager (system administrator)” and journal-scoped
managers. Preserve the current registered-title and metadata ownership rules unless
the university explicitly changes them. Do not silently grant system managers
journal-title editing as a side effect of introducing the role.

D01–D04 carry forward the product direction recorded in the original discussion.
The press profile alone does not establish institutional sign-off on those changes.
At phase 0, record who can approve the revised action matrix and who will own
bootstrap and recovery. Keep open decisions visible to the release owner.

## 3. Gap register

### G01 — Platform and journal authority are mixed

**P1 · Confirmed · Decisions D01, D03, D05.**

Evidence: [permission slugs](../../backend/src/rbac/permission-slugs.ts),
[RBAC grants](../../backend/src/rbac/rbac.service.ts),
[seed accounts](../../backend/src/seed/accounts.ts).
`journal_manager` has global user-role, email, and audit permissions alongside
journal-scoped editorial rights. There is no separate system-manager role.

Implementation:

1. Inventory every controller/service using `USERS_MANAGE_ROLES`,
   `EMAIL_MANAGE_REMINDERS`, and `AUDIT_LOG_VIEW`; classify platform versus journal scope.
2. Write an action matrix covering actor, target, journal, resource state, and
   conflict of interest. Include direct service calls, invitation acceptance, and recovery.
3. Add distinct platform and journal administration permissions. Share policy
   helpers across endpoints; avoid a universal administrator bypass.
4. Add `system_manager` with migrations and explicit bootstrap provisioning.
   Do not promote every current journal manager or select an administrator by email convention.
5. Migrate grants and update sessions, UI navigation, EN/AR messages, seeds,
   Swagger, authorization docs, and deployment bootstrap instructions together.
6. Coordinate the database and application cutover. `RbacService.onModuleInit`
   calls `ensureSeed` and reconciles role-permission links on every backend startup.
   An older build starting against the migrated database can reapply its manager
   grants. Rehearse the supported restart and rollback sequence on a restored copy.
   Exercise bootstrap from the production image with development fixtures absent.

Verification:

- [ ] Fresh and existing databases migrate without granting platform authority to journal managers.
- [ ] After restart and rollback rehearsal, journal managers still lack platform grants,
      old sessions cannot use removed grants, and a designated platform operator retains access.
- [ ] Journal A's manager cannot invoke platform account/manager administration, including by direct API calls.
- [ ] Platform manager can administer journal managers without automatically reading private reviews if D05 is adopted.
- [ ] Author/editor/reviewer/copyeditor workflows retain their existing scope.

### G02 — Self-administration and seat transfer remain possible

**P1 · Confirmed · Decisions D02, D03.**

Evidence: `setRolesForUser`, `setJournalScope` in
[UsersService](../../backend/src/users/users.service.ts), and
`setJournalSlugsWithinActor` in
[JournalMembershipService](../../backend/src/journals/journal-membership.service.ts).
Self-role additions are blocked; removal is not categorically blocked. Manager
membership writes explicitly support transferring the actor's seat.

Implementation:

1. Reject self-targeted administrative mutations in a shared service policy,
   covering full role replacement, incremental changes, memberships, and future suspension.
2. Remove journal-manager authority to mutate manager appointments, including indirect transfer.
3. Define no-op behavior consistently; a disabled button is not authorization.
4. Keep self-profile editing and consenting to a valid invitation on separate paths.

Verification:

- [ ] Own role addition, removal, replacement, journal removal, transfer, and suspension are rejected without writes.
- [ ] Another authorized system manager can perform allowed changes and produces an audit event.
- [ ] Invitation consent cannot be abused to manufacture a self-grant.
- [ ] Tests exercise services and HTTP endpoints, not only hidden UI controls.

### G03 — Global roles cannot cleanly represent journal-only removal

**P1 · Confirmed architectural limitation · Decision D04.**

Evidence: [user roles](../../backend/src/entities/user-role.entity.ts),
[journal memberships](../../backend/src/entities/journal-membership.entity.ts),
`setRolesForUser` / `assertRemovalWithinActorJournals` in UsersService.
Roles belong to a shared account. Removal guards already reject some changes
affecting journals outside the actor's scope; this is a protection, not proof that
all cross-journal mutations are allowed. However, global role removal is not the
same operation as ending one journal appointment. For roles covered by
`setJournalScope`, scoped membership replacement already preserves seats
outside the acting manager's journals. Start by exercising that API with a
person serving A and B. Reuse it wherever removal from A preserves B's
effective access and handles outstanding assignments correctly.

Implementation:

1. Separate platform-role APIs from journal-appointment APIs with explicit journal identifiers.
2. Choose and document how journal grants contribute to effective permissions.
   Prefer journal grants as the authority for scoped work; retain global role rows
   only as capability indexes if needed for compatibility.
3. End a journal appointment without clearing the shared capability required elsewhere.
4. Define treatment of active assignments and historical attribution when an appointment ends.
5. Migrate existing role/membership combinations; produce a report of orphaned roles,
   memberships without capabilities, duplicate seats, and journals without leadership.

Verification:

- [ ] A person holding appointments in A and B can be removed from A while B remains usable.
- [ ] A's manager cannot change B even when submitting B in a forged payload.
- [ ] Multi-role users retain author access and cannot act editorially on their own manuscripts.
- [ ] Every migrated appointment produces the intended effective rights, including zero-membership accounts.

### G04 — User and audit listings lack journal visibility boundaries

**P1 · Confirmed · Decisions D01, D04, D05.**

Evidence: `listForRoleAdmin` in [UsersController](../../backend/src/users/users.controller.ts)
does not pass the actor; [AuditController](../../backend/src/audit/audit.controller.ts)
passes query filters without actor scope to [AuditLogService](../../backend/src/audit/audit-log.service.ts).
Journal managers receive both permissions. Listing users for invitation discovery
can be legitimate, but it must not expose a global administration surface by accident.

Implementation:

1. Define separate minimal account discovery, own-journal staff listing, and platform account listing.
2. Give discovery a minimal response and enumeration/rate-limit policy; do not expose unrelated memberships.
3. Add server-derived journal scope to journal audit queries; reserve platform logs for platform administrators.
4. Introduce journal identifiers in domain audit events where missing. Deny or redact
   unscoped historical records for journal actors; do not guess a journal from an actor's current seats.
5. Apply scope consistently to totals, filters, detail views, pagination, and exports.

Verification:

- [ ] A's actor cannot infer B's private actions or unrelated staff details from responses or counts.
- [ ] Journal-less/global events are not exposed through journal audit endpoints.
- [ ] Platform auditing still permits authorized incident investigation without leaking manuscript content.

### G05 — Invitations are global, detached, and not reauthorized at acceptance

**P1 · Confirmed/Risk · Decisions D03, D04.**

Evidence: [RoleInvitation](../../backend/src/entities/role-invitation.entity.ts)
has no journal identifier; `createPrivilegedRoleInvitation` and `acceptRoleInvitation`
in UsersService. Acceptance checks recipient, status, and expiry, then grants the
global role and saves status separately. It does not revalidate inviter authority.
The exact race consequences require database tests.

Implementation:

1. Model the offered appointment explicitly: journal, role, inviter, recipient,
   expiry, and status. Distinguish platform-role invitations if supported.
2. Validate authority on creation and acceptance. Adopt explicit cancellation on
   inviter removal or require a current authorized sponsor; document the choice.
3. Lock/conditionally claim pending invitations; grant appointment and record acceptance atomically.
4. Check singleton seat availability without silently displacing its current holder.
5. Include journal identity in bilingual invitations and consent screens.
6. Define migration treatment of old invitations without a journal; do not infer scope silently.

Verification:

- [ ] Wrong recipient, expired/cancelled invitation, or an inviter without current
      authority over the offered appointment fails without grants. A valid offer
      can appoint a first-time member to the named journal.
- [ ] Concurrent accept/accept and accept/cancel produce one valid final result.
- [ ] An occupied manager/editor seat cannot be overwritten by acceptance.
- [ ] Acceptance, cancellation, and retries do not generate duplicate grants or messages.

### G06 — Administrative mutations can commit partially

**P1 · Confirmed boundaries; failure impact requires tests.**

Evidence: `setRolesForUser` performs role assignment, membership removal,
staff release, and session revocation sequentially. `setJournalScope` updates
memberships before separately releasing staff. Invitation acceptance likewise
uses separate writes. Existing local transactions do not make the overall action atomic.

Implementation:

1. Map each database write and external effect for role, appointment, invitation,
   suspension, and staff handover operations.
2. Use an explicit transaction/EntityManager across authoritative database changes,
   including mandatory domain audit events and security-version updates.
3. Put retryable follow-up notifications in the existing transactional outbox.
4. Ensure stale JWT claims cannot retain authority after a committed revocation;
   choose live checks or a security-version mechanism and test all transports.
5. Make retries idempotent and order locks consistently to avoid deadlocks.

Verification:

- [ ] Inject failure after every write; either all authority changes commit or none do.
- [ ] Notification/broker outages do not create partial grants or restore lost authority.
- [ ] Previously issued HTTP tokens and WebSocket connections lose revoked authority as designed.
- [ ] Retrying a request does not repeat staff transfers or events.

### G07 — Leadership continuity is checked at the wrong scope

**P1 · Confirmed/Risk · Decision D06.**

Evidence: UsersService counts global editor/manager role holders before removal;
membership replacement is a separate path. Counts do not prove leadership coverage
per active journal. Concurrent count-and-remove requests need reproduction.

Implementation:

1. Define required coverage for active journals, inactive journals, and temporary vacancies.
2. Protect at least one active system manager using transaction-level serialization
   or an equivalent invariant shared by removal and suspension paths.
3. Implement authorized journal handover without an unintended vacant interval.
4. Write and rehearse initial provisioning and emergency recovery; record recovery
   actions, rotate credentials, and invalidate affected sessions.

Verification:

- [ ] Two concurrent removals/suspensions cannot leave zero active platform managers.
- [ ] Last-role protections cannot be bypassed through membership or account-status APIs.
- [ ] Handover preserves journal coverage and does not grant the outgoing actor extra scope.
- [ ] Recovery succeeds on a clean installation and a restored database without a public bypass endpoint.

### G08 — Retraction removes the public record without a public notice

**P1 for scholarly publication · Confirmed · Decision D08.**

Evidence: `retractSubmission` in
[CopyeditWorkflowService](../../backend/src/submissions/copyedit-workflow.service.ts)
accepts no reason/notice, clears public-file flags, and changes status;
`findPublishedOne` in [PublicationCatalogService](../../backend/src/submissions/publication-catalog.service.ts)
accepts only `published`. This makes the ordinary public article lookup fail after retraction.

Implementation:

1. Define retraction, correction, expression of concern, and exceptional removal
   separately; implement only the approved scope and track deferred workflows.
2. Add a durable notice with authorizing actor, date, public rationale, and article link.
   Keep private investigative notes separate.
3. Preserve the canonical landing page and citation; label the article and formats
   appropriately under the approved policy rather than silently serving an old unmarked file.
4. Propagate status to catalog, issue pages, citation metadata, search, OAI, and feeds.
5. Migrate already-retracted rows to an explicit legacy notice state; do not fabricate reasons.

Verification:

- [ ] Original public URL returns an identifiable retracted record linked to its notice.
- [ ] Search/citation/OAI representations agree; private investigations remain private.
- [ ] Exceptional removal follows a distinct authorized procedure.
- [ ] Concurrent/retried retractions produce one durable decision and notice.

### G09 — Publication does not require explicit approved final artifacts

**P1 for publication integrity · Confirmed; scenario tests required · Decision D07.**

Evidence: [setPublishedManuscriptFile](../../backend/src/submissions/publish-public-files.ts)
chooses the newest `manuscript` and returns null when none exists. The publishing
caller ignores that return. Constructor submissions use `manuscript_constructor`.
Copyediting readiness checks exist, but they do not identify the approved final bytes.

Implementation:

1. Reproduce constructor-only, upload-only, and mixed submissions through production.
2. Define the publication artifact model: explicit file version, checksum, MIME,
   approving actor/time, and metadata snapshot. Decide supported PDF/DOCX/HTML outputs.
3. Require explicit selection and approval rather than a newest-file heuristic.
4. Validate file ownership, existence, finality, issue/journal scope, approvals,
   and conflicts inside the publishing transaction or against immutable versions.
5. Couple readiness to the approved version: later edits must invalidate approval.
6. Backfill already-published artifact references from actual public files and report ambiguity.

Verification:

- [ ] Missing/foreign/unapproved/deleted files prevent publication without a status change.
- [ ] Every supported manuscript source produces a deliberate public artifact.
- [ ] Uploading a newer unapproved file cannot change what becomes public.
- [ ] Two concurrent publish requests yield one publication event.
- [ ] Existing copyeditor assignments created before conflict checks cannot let an author self-publish; reproduce and close that path if present.

### G10 — Generated manuscript replacement destroys version history

**P1 for retained submitted records; P2 for draft artifacts · Confirmed.**

Evidence: `replaceSubmissionFilesOfKind` in
[SubmissionFileService](../../backend/src/submissions/submission-file.service.ts)
unlinks bytes and removes rows; constructor generation in
[SubmissionLifecycleService](../../backend/src/submissions/submission-lifecycle.service.ts)
uses this operation. This does not establish that all uploaded revision history is deleted.
During constructor submission, generation and replacement precede the citation
and readiness checks. A rejected submission can therefore already have changed
its attachments. When an author requests an attachment through the generation
endpoint, the default kind is `manuscript`, so cover existing uploads in that case.

Implementation:

1. Classify disposable draft previews versus submitted, reviewed, copyedited,
   approved, and published artifacts.
2. Make retained versions immutable with checksum, source, creator, round,
   stage, predecessor, and retention classification.
3. Attach review packages and approvals to versions, not a mutable current-file slot.
4. Replace destructive updates with pointer/version changes. Garbage-collect only
   unreferenced disposable files after a grace period.
5. Stage file writes and database references safely; reconcile orphans and missing bytes.

Verification:

- [ ] Regeneration cannot erase a document already used for review or approval.
- [ ] A failed resubmission preserves the previous review package, including its
      database references and readable bytes. Exercise failure after generation.
- [ ] A reviewer opening an earlier round sees the document assigned to that round.
- [ ] Storage failure/database rollback leaves no authoritative reference to missing bytes.
- [ ] Cleanup never removes a retained or published artifact.

### G11 — Title edits change workflow URLs

**P2 · Confirmed; old-link failure requires route tests.**

Evidence: `update` in SubmissionLifecycleService regenerates the slug from the title
during editable states, including requested revisions. Existing email links retain their original text.

Implementation:

1. Test old links after title changes and inventory existing redirects/aliases.
2. Adopt stable public/workflow identifiers; either keep the original slug or retain
   aliases with access-aware redirects. Decide once and document canonical URL behavior.
3. Prevent alias reuse and cross-record redirects; preserve locale and authorization.
4. Keep OAI identifiers and citation identifiers stable independently of display titles.

Verification:

- [ ] Old invitation, notification, and bookmark URLs still resolve after a title edit.
- [ ] Alias resolution cannot reveal a private manuscript or point to another submission.
- [ ] Canonical metadata and search use the chosen stable URL.

### G12 — Citation policy scope and automated blocking need separation

**P2 · Confirmed scope bug; enforcement policy pending · Decision D09.**

Evidence: `minJournalSelfCitations: 2` in the
[style profile](../../backend/src/manuscript-styles/profiles/damascus-university-journal-v1.profile.ts)
is recorded as policy in [style documentation](../styles/damascus-university-journal-v1.md).
`assertJournalSelfCitations` queries published titles without journal filtering,
despite describing the requirement as this journal. Pre-submit analysis blocks on
format/reference issues in [PreSubmitAnalysisService](../../backend/src/submissions/pre-submit-analysis.service.ts).

Implementation:

1. Preserve the documented minimum until the university explicitly changes it.
2. Pass the submission journal into citation validation and use that journal's catalog.
3. Test false matches from duplicate titles and distinguish heuristic matches from verified citations.
4. Inventory deterministic validation versus LLM/heuristic checks and external-service failures.
5. Specify hard errors, advisory warnings, unavailable results, and auditable editorial
   exceptions. Do not silently turn advisory checks into mandatory approvals.
6. Apply approved policy consistently across uploaded and constructor manuscripts,
   journal profiles, languages, and resubmission rounds.

Verification:

- [ ] Journal B citations do not satisfy Journal A's requirement unless policy explicitly allows it.
- [ ] Service timeout does not masquerade as a confirmed manuscript defect.
- [ ] Exceptions require authority and a reason; authors cannot bypass required checks.
- [ ] Uploaded and constructor submissions receive the documented equivalent treatment.

### G13 — Request logging is not a durable administrative history

**P1 for privileged mutations · Confirmed.**

Evidence: [AuditMiddleware](../../backend/src/audit/audit.middleware.ts) logs after
response completion, supports sampling, and calls recording without awaiting it.
[AuditLogService](../../backend/src/audit/audit-log.service.ts) catches insert failures.
The [audit entity](../../backend/src/entities/audit-log.entity.ts) records request/action
metadata, not authoritative before/after appointment history with journal scope.

Implementation:

1. Retain sampled request logs for operations; add mandatory domain events for
   grants, revocations, membership changes, suspension, recovery, decisions, and publication.
2. Write successful domain audit records atomically with their authoritative change.
   Capture actor, target, journal, action, safe before/after values, time, and correlation ID.
3. Audit denied high-risk attempts separately without leaking confidential text or credentials.
4. Establish access, retention, export, and tamper-resistance policy; append-only
   application behavior alone does not prevent privileged database modification.

Verification:

- [ ] Sampling cannot omit a successful privileged domain mutation.
- [ ] Failure to store mandatory audit evidence follows the declared transactional policy.
- [ ] Journal-scoped viewers cannot see foreign/global events.
- [ ] Audit payload tests cover passwords, tokens, review text, and private correspondence.

### G14 — Constructor collaboration conflicts with HTTP authentication

**P2 if enabled · Confirmed incompatibility; runtime/security impact pending.**

Evidence: [client hook](../../frontend/src/lib/use-constructor-collab.ts) reads
`folio_access` from `document.cookie`; [auth cookie options](../../backend/src/auth/auth-cookie.util.ts)
make it httpOnly. The URL helper uses a localhost backend fallback and cannot parse
an empty same-origin API setting as an absolute URL. The
[gateway](../../backend/src/submissions/constructor-collab.gateway.ts) verifies a JWT
independently, without the HTTP revocation check, and keeps room state in process.
Client timestamps influence which content wins. No claim of a reproduced exploit is made.

Implementation:

1. Decide whether collaboration is supported for launch; disable and describe it
   honestly if deferred, without disrupting ordinary draft saves.
2. If supported, use authenticated same-origin upgrade cookies or a short-lived,
   purpose-bound ticket. Never make the access cookie readable to JavaScript.
3. Validate Origin, expiry, revocation, ownership, editable workflow status, payload
   schema/size, and rate limits. Remove long-lived access tokens from URLs.
4. Use server revisions and reject stale/conflicting updates; retain conflict recovery.
5. Define reconnection, room cleanup, memory bounds, and multi-instance behavior.

Verification:

- [ ] Works with httpOnly cookies, empty API base, TLS, and production proxy routing.
- [ ] Logout/revocation/suspension removes live access; foreign Origins and users fail.
- [ ] Submitted/accepted manuscripts cannot receive unauthorized editable-state sync.
- [ ] Clock skew, two devices, stale writes, large messages, and disconnects cannot silently corrupt a draft.

### G15 — Account suspension is not an explicit administrative workflow

**P1 for production administration · Confirmed absence in inspected model/routes.**

Evidence: [User](../../backend/src/entities/user.entity.ts),
[UsersController](../../backend/src/users/users.controller.ts), and auth controllers
have no dedicated suspension lifecycle found in this pass. Session revocation exists
and should be reused. No full assertion about all deployment controls is made.

Implementation:

1. Separate platform account suspension from ending one journal appointment.
2. Add reason, actor, timestamps, status, reinstatement, and retention rules.
3. Enforce state during login, refresh, HTTP authorization, service actions, and WebSocket use.
4. Invalidate sessions and block reuse; apply self-administration and last-manager rules.
5. Preserve manuscripts, reviews, historical attribution, and appointments unless an
   explicit independent action changes them. Do not use cascade account deletion as suspension.
6. Decide MFA/step-up requirements for platform administrators as a separate risk decision.

Verification:

- [ ] Suspended accounts cannot login, refresh, use existing tokens, or keep privileged sockets.
- [ ] Reinstatement does not silently recreate sessions or expired appointments.
- [ ] Suspending an author does not erase their published articles or review history.
- [ ] A journal manager cannot suspend a shared account platform-wide.

### G16 — Backup, restore, and alerting claims need deployment evidence

**P1 launch gate · Operationally unverified · Decision D10.**

Evidence: [deployment runbook](../DEPLOYMENT.md) includes backups;
[PRESS-PROFILE](../PRESS-PROFILE.md) states daily backups and recovery targets;
[SLOs](../slo.md) calls alerting future work. Repository instructions are not proof
that production jobs, off-host copies, or recovery drills exist.

Implementation:

1. Obtain deployment inventory: databases, uploads, queues, secrets/configuration,
   encryption keys, storage locations, service owners, and external dependencies.
2. Implement and monitor backups consistent with the declared daily 02:00 policy;
   choose/document scheduler timezone and include both databases and matching file state.
3. Verify the press profile's 90-day retention and weekly encrypted copy to a
   physically separate off-site server. Record access, key recovery, and how
   database snapshots correspond to the captured uploads.
4. Restore to an isolated environment, verify database/file integrity, authenticate,
   open a retained manuscript, and exercise an editorial transition.
5. Measure RPO/RTO against 24 hours / under four hours. Record results and failure handling.
   Record the age of the newest usable recovery point for both local and
   site-loss scenarios. A weekly off-site copy alone can exceed the 24-hour
   target after site loss. Resolve target scope or increase copy frequency
   with the university before signing off on that scenario.
6. Configure actionable alerts for backup failure, missing uploads, storage exhaustion,
   outbox/DLQ growth, authentication errors, and availability; test delivery to operators.

Verification:

- [ ] Timed recovery evidence meets the documented target and includes uploaded bytes.
- [ ] Failed/stale backup and service-outage alerts reach the responsible operator.
- [ ] Restored sessions/secrets and replayed messages follow documented safe recovery behavior.
- [ ] Public claims about preservation describe actual university backups, not unconfigured services.

## 4. Additional risks requiring focused reproduction

These were exposed while verifying the original findings. They are investigation
tasks, not established production incidents.

### R01 — Concurrent duplicate reviewer invitation

Evidence: ReviewWorkflowService checks active duplicate assignments before entering
the transaction. It then locks the reviewer for availability/capacity, but does not
repeat that duplicate check under the lock. The round migration creates a normal
index, not a unique constraint. Reviewer capacity locking already exists; do not
misreport this as a missing capacity lock.

- [ ] Reproduce simultaneous invitations for the same submission/reviewer/round,
      including when reviewer capacity is unset.
- [ ] If confirmed, move/repeat the check under shared locking and add an appropriate
      partial unique index for non-declined assignments after resolving legacy duplicates.
- [ ] Verify decline/reinvite, later rounds, and concurrent retry behavior.

### R02 — Manuscript updates can race workflow transitions

Evidence: author metadata update reads status, mutates the loaded entity, then
calls `save` without a shared status claim or version predicate. Workflow transitions
have compare-and-swap protection, but author updates do not share that guard.

- [ ] Race draft/revision saves against submit and editorial decisions on PostgreSQL.
- [ ] Determine whether stale fields/status are overwritten; do not assert exact
      TypeORM behavior without reproduction.
- [ ] Apply optimistic versioning or transactional state checks if needed and
      return a recoverable conflict without losing unsaved client work.

### R03 — Historic and later-created conflicts may bypass creation-only checks

Evidence: new copyeditor assignment rejects author/contributor conflicts, while
some assignment actions rely on stored assignment ownership. Contributors can be
edited in revision states; existing assignment rows may predate the new checks.

- [ ] Audit existing reviewer/copyeditor/staff assignments for conflicts.
- [ ] Reproduce adding an assigned staff member as a contributor after assignment.
- [ ] Define conflict revalidation on action, recusal, reassignment, and historical
      access without deleting already-submitted evidence.

### R04 — Product lifecycle coverage needs explicit decisions

The inspected status enum does not model withdrawal, corrections, or expressions
of concern. Journal issue selection exists, but the inspected journal controller
does not expose a complete issue scheduling/management workflow.

- [ ] Inventory all controllers, service entry points, UI, and seeds before declaring these workflows absent.
- [ ] Decide launch scope for author withdrawal, editorial reopening/appeal,
      journal transfer, issue creation/scheduling, correction notices, and final-proof approval.
- [ ] Define authorization, historical record, notifications, and tests for each adopted workflow.
- [ ] Mark deferred features explicitly; absence of full OJS feature parity alone is not a defect.

### R05 — Single-instance assumptions and destructive deletion relations

Notifications and constructor rooms use in-process state. Submission author and
reviewer relations include cascade deletions. These are not evidence of an exposed
account-deletion endpoint, nor proof that one-instance deployment is invalid.

- [ ] Verify the actual replica count and document a supported single-instance deployment if appropriate.
- [ ] Before scaling, provide shared event delivery and test reconnect/lost-event recovery.
- [ ] Inventory every account-deletion path, maintenance script, and database policy.
- [ ] Ensure suspension and privacy handling preserve required scholarly records;
      prohibit unsafe hard deletion or redesign foreign-key behavior where justified.

## 5. Implementation sequence and dependencies

| Phase | Work                                                                           | Must be established before starting                                                       | Exit evidence                                                           |
| ----- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 0     | Reproduce gaps; action matrix; policy reconciliation; migration inventory.     | This baseline and institution's current role definitions.                                 | Exact API scenarios, data report, approved/pending decision list.       |
| 1     | G01–G04, G07: authority, self-protection, journal appointments, privacy.       | D01–D06 resolved; platform bootstrap/recovery designed.                                   | Cross-journal/self-action matrix passes through real HTTP and services. |
| 2     | G05–G06, G13, G15: atomic lifecycle, invitations, audit, suspension.           | Phase 1 scope model; transactional policy helper design.                                  | Failure-injection and concurrency tests, token revocation checks.       |
| 3     | G09–G11, R02–R03: immutable versions, approved publication, stable identity.   | File/approval model selected. Implement retained versions before tying approvals to them. | Historical-round and approved-byte tests, legacy backfill report.       |
| 4     | G08, G12, R04: public record and editorial policies.                           | Phase 3 identity/version foundations; policy decisions recorded.                          | Public retraction/metadata consistency, approved policy scenarios.      |
| 5     | G14 or explicit feature deferral; R01/R05 according to verified impact.        | Authentication/session model settled; supported deployment shape declared.                | Browser/proxy/socket tests and bounded-state evidence if enabled.       |
| 6     | G16; full regression and release rehearsal. Begin backup inventory in phase 0. | Releasable schema and supported deployment configuration.                                 | Restore drill, monitoring evidence, release checklist.                  |

Ship small coherent changes with migrations and focused tests. Do not combine a
new role, destructive schema migration, file rewrite, and publication redesign in
one opaque release. Temporary restrictions should deny unsupported privileged
actions explicitly rather than leave a partially functional administration UI.

Phase 1 is an implementation checkpoint. Before exposing the new administration
paths, bring forward the G06 transaction and revocation checks and G13 audit
records for those mutations. Include invitation creation and acceptance in the
same cutover, or close those paths until G05 ships. An earlier phase passing its
tests does not authorize leaving an older grant path active.

## 6. Mandatory verification procedure for every step

1. **Verify premise:** reproduce the reported path against the current revision.
   Close or revise findings disproved by evidence; retain the reason in this document.
2. **Verify authority:** compare behavior to the action matrix and the latest
   institutional policy. Mark unresolved choices pending; do not claim approval from OJS.
3. **Verify design:** identify invariants, transaction boundary, security-sensitive
   inputs, failure modes, compatibility, and migration effects before writing code.
4. **Add a regression test:** demonstrate the forbidden behavior or missing guarantee,
   then implement the correction. Use a real database for locking/constraint claims.
5. **Check neighboring paths:** API and services, full versus incremental updates,
   invitations, memberships, multi-role accounts, and legacy rows.
6. **Run bounded validation:** focused unit/integration tests, type-check/build,
   lint, bilingual UI checks, and relevant browser scenarios. Expand only as justified.
7. **Verify migration and recovery:** apply to fresh and representative restored
   databases. Check counts and invariants; rehearse rollback/forward recovery.
8. **Record evidence:** commit, commands, environment, test results, remaining
   limitations, and decision references. Check off only the acceptance conditions satisfied.

Use this record per change:

```text
Gap / step IDs:
Revision and migration IDs:
Premise reproduction and result:
Decision IDs; pending policy choices:
Invariant and transaction boundary:
Tests / commands / environment / results:
Migration and recovery evidence:
Residual risks or explicit deferrals:
Reviewer and date:
```

## 7. Minimum scenario matrix

Use separate test actors: two system managers; manager A; manager B; editors A/B;
section editor A; reviewer in A+B; copyeditor; author who also holds staff roles;
contributor with normalized-email match; suspended account; unrelated authenticated
user; anonymous reader. This is a test fixture design, not production account provisioning.

| Scenario                                                      | Expected invariant                                                          |
| ------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Journal A actor forges journal B in URL/body/query.           | Forbidden; no write, private data, foreign count, or outbox side effect.    |
| Administrative actor targets self through any mutation shape. | Rejected under D02, including indirect seat transfer.                       |
| A's appointment removed from a person also serving B.         | B's appointments and allowed actions survive.                               |
| Inviter loses authority before acceptance.                    | No stale-authority grant.                                                   |
| Two administrators mutate the same leadership/invitation.     | One coherent state; continuity preserved.                                   |
| Request fails between role/membership/audit writes.           | All authoritative changes commit together or roll back.                     |
| Old token/socket used after revocation or suspension.         | No revoked action succeeds.                                                 |
| Author also has editor/copyeditor role.                       | Author access works; confidential/editorial conflict protections remain.    |
| Manuscript regenerated after review/proof approval.           | Retained original remains; new content needs fresh approval where required. |
| Publish from upload/constructor/mixed source.                 | Explicit approved artifact; no null file or newest-file substitution.       |
| Retracted article accessed through original URL/search/OAI.   | Consistent labeled record and notice under adopted policy.                  |
| Two simultaneous draft saves or invitation requests.          | No silent lost update or duplicate active assignment.                       |
| Arabic UI, English UI, keyboard-only navigation.              | Same permissions, meaningful errors, direction, and confirmation behavior.  |
| Total service loss and restore.                               | RPO/RTO verified with actual database and upload bytes.                     |

## 8. Migration and release gates

- [ ] Explicit system-manager provisioning approved; existing managers not silently promoted.
- [ ] Existing role/membership/invitation/assignment conflicts reported and resolved.
- [ ] Legacy invitation scope is resolved or invitations expired and reissued deliberately.
- [ ] File-version and public-notice backfills retain original evidence; no invented approvals or reasons.
- [ ] Schema changes use migrations, not TypeORM synchronize.
- [ ] Shared contracts and protobuf changes regenerated only where actually needed.
- [ ] No hidden reliance on sample accounts or development credentials.
- [ ] A/B journal isolation, self-action, concurrency, and failure-injection scenarios pass.
- [ ] Verify the press profile's double-anonymous review on one complete round:
      inspect what the reviewer and author actually receive, including file
      names, document contents and embedded metadata for each launch format.
      Start with the response-mapper and review-file release tests, then record
      the editorial check or software control responsible for the delivered bytes.
- [ ] Required runtime behavior works behind the production proxy with secure httpOnly cookies.
- [ ] Relevant full test suites, builds, and CI checks pass; unresolved failures identified explicitly.
- [ ] Restore rehearsal and alert delivery documented; rollback does not restore revoked access unnoticed.
- [ ] University policies, product specification, API notes, data model, authorization docs,
      seed guidance, and bilingual UI agree on the implemented behavior.
- [ ] A responsible operator accepts residual risks and explicit feature deferrals.

Do not equate a green subset of tests with production readiness. Release approval
depends on the affected policy, migration, runtime, and operational gates above.

## 9. Existing checks and previously completed narrow fixes

Review rerun on the baseline above from the repository root:

```sh
npm --prefix backend test -- --runInBand --runTestsByPath src/users/users.service.role-changes.spec.ts src/journals/journal-membership.service.spec.ts src/submissions/copyedit-workflow.publish-retract.spec.ts src/rbac/rbac.service.spec.ts
```

All four suites passed (49 tests). The role-change and membership tests
explicitly expect self-removal and transfer of the acting manager's seat.
When implementing D02/D03, change those expectations and keep the separate
test that rejects removing a role held in another journal. The publication
suite checks retraction and public-file demotion with mocked dependencies.
These runs supply service-level evidence. PostgreSQL concurrency, actual file
delivery, browser sessions, and restore times still need their respective gates.

Commit `8623866` already added or refined author/contributor conflict checks,
staff-only roster checks, editorial routing fallback, workflow-recipient filtering,
review-round display, constructor-content validation, and submission UI behavior.
Keep them as regression constraints; they are not proof of the complete authority model.

Reported checks from that implementation session:

- Eight targeted backend suites passed: 79 tests.
- Frontend `tsc --noEmit` passed.
- Backend `tsc --noEmit -p tsconfig.build.json` passed.
- Targeted lint and the commit's pre-commit hooks passed.
- Broad backend `tsc --noEmit` reported errors in test fixtures outside those fixes.

Those results are historical, not rerun for every finding in this document. The
discovery pass did not complete the full end-to-end, concurrency, or operational
verification prescribed here. Recheck errors against the current baseline before
calling them pre-existing; do not blindly suppress or exclude failing tests.

## 10. Reference checks and corrections to earlier discussion

Primary sources consulted on 2026-11-29:

- [PKP OJS site administration](https://github.com/pkp/pkp-docs/blob/main/learning-ojs/site-admin/en/index.md):
  supports distinguishing installation administration from journal work. Folio's
  proposed no-automatic-editorial-access rule is its own policy proposal.
- [PKP production workflow](https://github.com/pkp/pkp-docs/blob/main/learning-ojs/editorial-workflow/en/production.md):
  supports explicitly handling production artifacts and proof approval; it does
  not prescribe Folio's exact storage model or role grants.
- COPE's 2019 guidance calls for a freely available notice identifying the article,
  who retracted it and why, with a link to the article wherever possible.
  The university still needs to specify exceptional removal and the local notice
  workflow. [COPE retraction guidelines, version 2](https://members.publicationethics.org/sites/default/files/retraction-guidelines-cope.pdf)

Corrections/qualifications retained deliberately:

1. Membership updates already preserve seats outside the actor's journals.
   The finding is not that every user-management endpoint is unrestricted.
2. Reviewer capacity already uses a pessimistic lock. R01 concerns duplicate
   checking outside that lock, not an absence of concurrency protections everywhere.
3. Journal self-citations are documented policy. The confirmed defect is the
   cross-journal query; changing the policy itself is a separate decision.
4. Backup targets are documented; actual deployed scheduling and restoration
   were not verified. Missing repository automation alone does not prove no backups exist.
5. Some generated files are destructively replaced. This is not evidence that
   every manuscript upload or every review revision is deleted.
6. Existing tests demonstrate bounded guarantees. Neither this document nor
   the earlier fixes certify the entire platform as ready for production.

## 11. Deferred verification ledger

Keep these entries visible until evidence is attached:

- [ ] Live database reproductions for G05–G07, G09, R01–R03.
- [ ] Real browser/proxy session reproduction for G14.
- [ ] Institution resolves D05–D08 and policy exceptions in G12.
- [ ] Full account/membership mutation inventory including seed and maintenance scripts.
- [ ] Production backup, restore, monitoring, replica, and recovery inventory.
- [ ] Expanded discovery of areas outside this pass: complete upload security,
      AI data handling/provider privacy, public metadata accessibility, issue administration,
      account privacy/deletion, and complete API authorization coverage.

This ledger prevents planned verification from being mistaken for completed verification.
