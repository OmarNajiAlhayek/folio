# Folio User Guide screenshots

The guide uses English and Arabic captures of the same scenarios. Each image has localized alt text in `frontend/messages/` and an entry in `frontend/src/lib/user-guide.ts`.

| Image                    | Article                         | Demo screen                                                                               | Viewport |
| ------------------------ | ------------------------------- | ----------------------------------------------------------------------------------------- | -------- |
| `registration.webp`      | Set up your account             | Registration and the ORCID iD field                                                       | Desktop  |
| `complete-profile.webp`  | Set up your account             | An incomplete legacy profile with an ORCID iD field                                       | Desktop  |
| `journal-section.webp`   | Start a submission              | New submission for the economics journal with a section selected                          | Desktop  |
| `manuscript-upload.webp` | Prepare and submit a manuscript | Required upload fields on the seeded author’s draft                                       | Desktop  |
| `dashboard.webp`         | Track your manuscript           | Author Dashboard showing an outstanding revision and a manuscript waiting for the journal | Desktop  |
| `revision.webp`          | Respond to a revision request   | Review rounds and the decision on the seeded study design manuscript                      | Desktop  |
| `revision-mobile.webp`   | Respond to a revision request   | The same manuscript on mobile, where users choose the round from a select field           | Mobile   |

Run the app on the seeded development database. From `frontend/`, run `node scripts/capture-guide-screenshots.mjs` with Playwright Chromium installed. The script defaults to `http://localhost:5240` and the seeded author. It recreates the incomplete-profile scenario in that browser session.

When a workflow label or control changes, update the article and recapture both locales. Check that the markup points to the intended control, the Arabic capture uses the right-to-left layout, and the guide remains readable on mobile. Record the updated dimensions in the image catalog if a crop changes.

The frontend logs article feedback by locale and article slug, and counts guide searches with zero results by locale. These events use the `user-guide` feature field. The event payload excludes search text and user identifiers.
