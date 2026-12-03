# Damascus University Journal backend (NestJS)

HTTP API for the Damascus University Journal peer-review workspace. Global prefix: **`/api/v1`**.

## Quick start

```bash
npm install
cp .env.example .env   # set DB_*, JWT_SECRET, etc.
npm run seed
npm run start:dev
```

- API: `http://localhost:5243`
- Swagger: `http://localhost:5243/api-docs`
- Health: `http://localhost:5243/api/v1/health`

### Development seed data

`npm run seed` populates all nine active catalog journals. Each journal receives
21 bilingual manuscripts, including 10 public articles across two issues. The
other manuscripts cover drafts, editorial queues, reviewer invitations, active and
completed reviews, revision requests, rejection, acceptance, copyediting, and
retraction. Seeded workflows include PDF files, review reports, and discussions.
Empty editorial boards receive five sample members.

The additional accounts use the password `FolioDemo123!`. Replace `artsj` with
the slug of any catalog journal:

| Role       | Example accounts                                                |
| ---------- | --------------------------------------------------------------- |
| Author     | `author1.artsj@folio.dev` through `author3.artsj@folio.dev`     |
| Reviewer   | `reviewer1.artsj@folio.dev` through `reviewer3.artsj@folio.dev` |
| Copyeditor | `copyeditor1.artsj@folio.dev`                                   |

The seed still provisions the existing demo accounts and journal staff. Run
`npm run seed` again to fill in missing examples. The `seed:perf` command
keeps its separate load-test fixtures.

### Demonstrate plagiarism checking

Each journal has an under-review fixture with a verbatim Arabic passage from a
published fixture in the same journal. A second, reviewed manuscript is
available for comparison. The test uses the same report and background worker
as the editor and assigned reviewer.

1. Run `npm run seed` in `backend/`.
2. Set `AI_SERVICE_ENABLED=true`, `AI_EXACT_MATCH_ENABLED=true`, and
   `AI_JOBS_CONSUMER_ENABLED=true` in the backend. Set
   `EXACT_MATCH_ENABLED=true` in the AI service and point `VECTOR_DB_*` at the
   same database. The `corpus` extra is sufficient for this scenario.
3. From `services/ai-service/`, run `python scripts/index_demo_corpus.py`.
   In a Compose deployment, run `docker compose run --rm ai-service python
scripts/index_demo_corpus.py` using the same Compose settings as the stack.
4. Sign in as `editor@folio.dev` with `Editor123!`. Open **Local public
   investment and regional growth: A methodological note** from the economics
   queue. Open **Text similarity check** and start the report.
   The overlapping case links to **Household spending and consumer prices:
   A comparative study** and displays the matching Arabic passage. Run the
   same check on **Employment transitions among graduates: A methodological
   note** for the comparison case.

## Documentation

Monorepo overview, all services, and sample accounts: [`../README.md`](../README.md).

| Topic               | Doc                                                                      |
| ------------------- | ------------------------------------------------------------------------ |
| REST contract       | [`../docs/API-NOTES.md`](../docs/API-NOTES.md)                           |
| Data model          | [`../docs/DATA-MODEL.md`](../docs/DATA-MODEL.md)                         |
| Email pipeline      | [`../docs/testing-email-pipeline.md`](../docs/testing-email-pipeline.md) |
| AI integration      | [`../docs/plans/ai-service.md`](../docs/plans/ai-service.md)             |
| Documentation index | [`../docs/README.md`](../docs/README.md)                                 |
| Copyedit workflow   | [`../docs/API-NOTES.md`](../docs/API-NOTES.md#copyediting)               |

## Container image

Production image, built from the **repository root** — the API links `packages/shared` and
`packages/nest-observability` through npm `file:` paths that a `backend/`-scoped build context
cannot resolve:

```bash
docker build -f backend/Dockerfile -t folio/backend .
```

Multi-stage: linked packages compiled first, then the API, then a runtime stage with only
`dist` and production dependencies — non-root (uid 1001), `dumb-init` as PID 1, healthcheck on
`/api/v1/health`. The default image has no browser, so it sets
`EQUATION_RENDER_MATHJAX_ONLY=1`; build with `--build-arg WITH_CHROMIUM=true` and set it to `0`
for the Chromium equation renderer.

Migrations run at startup unless `DB_MIGRATE_ON_START=false`; run them explicitly with
`npm run migrate:prod` (compiled migrations from `dist/db/migrations`).

Full stack and operations: [`../docs/DEPLOYMENT.md`](../docs/DEPLOYMENT.md).

## Tests

```bash
npm test
npm run test:e2e
npm run test:pipeline   # opt-in: assign → outbox → RabbitMQ (see docs/testing-email-pipeline.md)
npm run test:ai-jobs    # opt-in: AI job → outbox → RabbitMQ → worker (needs Postgres + RabbitMQ + ai-service)
```

### Optional: copyedit gRPC smoke

With ai-service running and `AI_COPYEDIT_ENABLED=true`:

```bash
npx ts-node scripts/smoke-copyedit-grpc.ts
```
