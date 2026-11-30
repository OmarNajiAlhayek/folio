# Folio demo handoff

Updated 2026-11-30, Asia/Damascus. The numbered gap descriptions capture the original baseline. The demo evidence section records implementation and verification. [Production readiness gap plan](production-readiness-gap-plan.md)

## User decisions

- Continue with the existing demo of nine operating journals. The owner will supply the real data later. Use isolated fixture databases for verification. Archive schema, IDs, file mapping and migration reconciliation require the source export.
- A system manager administers the platform. Reading or making editorial decisions on papers requires a separate journal appointment. A manager cannot remove their own authority or leave a journal without an active manager.
- Ordinary recovery uses official email. Administrative accounts require MFA. A system manager must be able to freeze an outgoing account and appoint a journal successor, with actor, time and before/after state in a durable audit record. The owner requires at least two active platform managers.
- Infrastructure staff own emergency recovery. It must use a server-only CLI, issue a one-time credential, force password change and MFA enrollment, and record the intervention in server and audit logs.
- Use PKP OJS as the first reference for editorial workflow, publication approval and post-publication changes. The demo uses a journal editor selecting a final PDF. OJS also supports other galley formats. [PKP production guide](https://github.com/pkp/pkp-docs/blob/main/learning-ojs/editorial-workflow/en/production.md) · [PKP publication guide](https://github.com/pkp/pkp-docs/blob/main/learning-ojs/editorial-workflow/en/publication.md)

## Demo implementation

- RBAC separates platform administration from journal staff. JWT authorization intersects signed claims with current database grants. Staff listings, counts, roles and singleton-seat holders are scoped to the requesting manager's journals. The UI separates global role controls from journal appointment controls.
- `UsersService.setJournalManagerJournals` checks live platform authority and consent for the specific journal. A serializable transaction locks selected journals, transfers the seat, updates staff routing and records the handover. The handover migration protects the history against update, delete and truncate. The platform audit screen displays it. Invitation creation and acceptance check the inviter's current authority, and acceptance refreshes the browser's access cookie.
- Submission slugs survive title edits. Constructor submission checks readiness before generating its file and scopes the journal-citation check. Reviewer duplication is checked under a reviewer lock. The unsupported cross-device constructor transport is disabled.
- Publication takes an explicit file ID, checks the PDF belongs to the submission, hashes its bytes and records the approving editor. The public endpoint serves the selected file. Copyeditor readiness is required. File deletion commits database changes before unlinking bytes, and approval records protect referenced files. The latest migrations cover handover history, publication approvals and journal-scoped invitations.
- Seed ordering now creates sections before submissions, assigns reviewers within journal scope and publishes via the journal editor. Demo account details are in [Development](../DEVELOPMENT.md). The primary and reserve platform accounts have no journal appointments. The read-only inventory script is `backend/scripts/readiness-inventory.sql`.

## Runtime and evidence

- At handoff, the frontend and backend were listening on loopback ports 5250 and 5253. Open [English](http://127.0.0.1:5250/en) or [Arabic](http://127.0.0.1:5250/ar). The public catalog endpoint is `/api/v1/public/journals`. The frontend proxies the API using `API_PROXY_TARGET=http://127.0.0.1:5253`.
- Docker containers `folio-readiness-demo-test` (PostgreSQL, host port 55439) and `folio-readiness-demo-mq` (RabbitMQ, host port 55679) were running on loopback. They are disposable. Check listeners and containers before starting anything. App processes may end between sessions.
- The displayed database is `folio_demo_final`. Migrations and a clean seed passed with synchronization and all seed resets disabled. Uploads are under `%TEMP%\folio-readiness-demo-55439`. The working services have their local connection configuration. For a fresh environment, follow the development guide with a newly named isolated database and separate upload directory. Never point a demo reset at the user's working data.
- The public catalog returned nine journals. SQL inventory found one editor and one manager per active journal, zero seats without a role, zero duplicate non-declined review assignments and one reviewer with no seat (`reviewer3@folio.dev`). All three published fixture articles exposed exactly one file. Each PDF downloaded through the frontend matched the SHA-256 in its approval row.
- On the separate `folio_demo_verified` database, the law manager took over economics. The service rejected self-management, vacancy creation and a transfer initiated by a journal manager. A repeated successful request left nine occupied seats and exactly one audit entry. That database now contains the handover. Repeating the original scenario there requires a fresh fixture or different initial seats.
- English and Arabic homepages returned HTTP 200. The existing `backend/scripts/smoke-auth.mjs` passed platform-manager login, authenticated profile, refresh, logout and rejection of the ended session through the frontend.
- The backend suite passed 916 tests, and frontend TypeScript passed. Run `npm run test:readiness-pg` from `backend/` against an isolated database for the four integration tests covering handovers, journal consent and sponsor authority, immediate cookie-based permissions after acceptance, section appointments and publication integrity. Full browser UI verification remains open.

## Resume here

1. Run the opt-in browser tests for email settings and journal staff, including platform and journal-manager navigation, against the existing demo when available.
2. Continue the production gaps when the owner moves beyond the demo. Mandatory MFA, suspension, enforcement of two active administrators, emergency recovery, versioned publication metadata, public retraction notices, exceptional removal, real archive import and the timed restore drill remain open.
