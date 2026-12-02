# What this app does, and who does it

Folio manages submissions to Damascus University’s journals, from the author’s first draft through peer review, copyediting, and publication. Readers can browse **Journals** and **Publications** without signing in. The interface supports English and Arabic, with a right-to-left layout in Arabic.

Signed-in navigation follows your account permissions. One account can hold several roles. Access to an individual manuscript also depends on the journal, your assignment or membership, and conflicts of interest.

## Getting started

A new registration gets author access. Verify your email if you register with email and password. Complete your profile with a display name and an ORCID iD to use signed-in workflows. The **Dashboard** brings together account settings, shortcuts, and any pending invitations.

Open **User Guide** (**دليل المستخدم** in Arabic) from the navigation for searchable instructions and localized screenshots. The author Dashboard shows which manuscripts need a response and who acts next on the others. Reviewers can open an active review directly from the Dashboard.

## The path of a paper

1. **Draft.** The author starts in **Submissions**, chooses a journal and an active section, fills in the submission details, and uploads the main manuscript. **Submit a manuscript** on a journal page opens the form with that journal selected.
2. **Submitted.** Folio routes the paper to eligible section editors linked to the chosen section. If none are eligible, it tries the journal’s editor-in-chief, then its journal manager. If nobody qualifies, the paper stays unassigned. Authors and listed contributors are excluded from editorial routing for their own paper. Folio notifies the assigned editorial staff on submission and resubmission. Resubmission keeps eligible existing assignees and tries routing again if none remain.
3. **Under review.** Editorial staff prepare the review files and can invite reviewers from that journal. Reviewers respond in **My reviews** and submit comments and a recommendation after accepting. The review method controls what participants can see. Folio supports open, anonymous, and double-anonymous review.
4. **Revisions requested, Accepted, or Rejected.** The editor-in-chief, journal manager, or assigned section editor with decision authority records the decision. An assigned section editor without that authority can send a recommendation. For a minor or major revision request, the author updates the paper and resubmits it. An accepted paper can move to copyediting. A rejection ends the submission workflow.
5. **Copyediting.** Editorial staff assign a copyeditor. The copyeditor can approve an assignment directly or send a revision request. After a request, the author updates the manuscript and marks it ready. Each assignment must reach **Ready for your review** before production can begin.
6. **Production and publication.** The editor-in-chief or journal manager selects **Send to production** after copyediting is ready. The submission status remains **Copyediting** during production. The editor-in-chief or journal manager selects an eligible issue in the same journal and the manuscript file to make public, then selects **Publish to catalog**. Publication changes the status to **Published** and adds the article to **Publications**.
7. **Retracted.** The editor-in-chief or journal manager can retract a published article for their journal. Retraction removes the article from the public catalog and ends the workflow.

The **Discussions** panel supports messages and attachments at the submission, review, copyediting, and production stages as they become available. Participants depend on the stage, assignment, and review method. In an anonymous review discussion, a reviewer cannot share a thread with the author or another reviewer.

## Roles and screens

| Role | Main menu | What you do there |
|---|---|---|
| Reader | Publications, Journals | Browse journals, issues, and articles. Download published manuscript files. |
| Author | Submissions | Create and submit drafts, track decisions, resubmit revisions, and respond to copyediting requests. |
| Reviewer | My reviews | Accept or decline manuscript invitations, read review files, and submit reviews. Reviewers who opt in during registration or profile completion can set availability and workload limits in **My reviews**. Journal membership makes you eligible for invitations from that journal. |
| Section editor | Section Editor | Work on assigned papers while you hold the journal role. Invite reviewers and recommend or record decisions according to your assignment. Help with the copyediting handoff. A journal manager can link you to multiple sections. |
| Editor-in-chief | Editor, Journal details, Search curation | See submitted papers for your journal, manage peer review, record decisions, assign copyeditors, start production, publish, and retract. Edit your journal’s ISSNs, aims and scope, and editorial board. Each journal has one editor-in-chief seat. |
| Copyeditor | Copyediting | Open your assigned manuscripts, request changes from the author, and approve assignments that are ready for editorial review. |
| Journal manager | Editor, Journal details, Users, Search curation | Manage the editorial queue and publication workflow for your journals. Edit registered titles, ISSNs, aims and scope, and editorial boards. Manage sections, section editor links, and staff memberships for those journals. Each journal has one manager seat. |
| System manager | Users, Email settings, Audit log | Manage account roles and journal appointment invitations, site-wide email templates and reminder policy, and the audit log. Editorial queues require a separate editorial role and journal scope. |

Use **Users** to distinguish a journal appointment from an invitation to review a specific paper. A system manager can invite an existing account to become an editor-in-chief, journal manager, section editor, reviewer, or copyeditor for a selected journal. Acceptance grants the role and normally adds the journal membership. An occupied journal manager seat requires an explicit handover. Section editors also need to be linked to a section to receive new papers automatically.

## Optional features

- The **Word Constructor** entry points are currently disabled. Use the upload workflow for new manuscripts.
- Keyword suggestions, similarity checks, reviewer matching, and copyediting analysis depend on the deployment’s configuration. Grammar checks also have a separate LanguageTool setting.
- **Search curation** is available to accounts with access to the editorial queue. Search indexing and curation depend on Typesense being enabled.

## Try it on a local copy

Use these accounts with the seeded development database.

| Sign in as | Password | Seeded role and scope |
|---|---|---|
| `author@folio.dev` | `Author123!` | Author |
| `editor@folio.dev` | `Editor123!` | Editor-in-chief of the economics journal |
| `section.econj@folio.dev` | `Section123!` | Section editor of the economics journal |
| `reviewer@folio.dev` | `Reviewer123!` | Reviewer for the economics journal |
| `reviewer2@folio.dev` | `Reviewer123!` | Reviewer for the law and education journals |
| `reviewer3@folio.dev` | `Reviewer123!` | Reviewer with no journal membership |
| `copyeditor@folio.local` | `Copyeditor123!` | Copyeditor with membership in every seeded journal |
| `manager@folio.local` | `Manager123!` | Manager of the economics journal |
| `system@folio.local` | `Manager123!` | System manager |
| `reserve@folio.local` | `Manager123!` | Reserve system manager |

The other seeded journals use `editor.<slug>@folio.dev`, `section.<slug>@folio.dev`, and `manager.<slug>@folio.dev` with the corresponding passwords above. Look for manuscripts with the `[Demo]` title prefix to try the workflow.
