# SUper

A platform where high-school students discover, build and showcase extracurriculars: projects and
events with QR ticketing, a moderated community feed, MindSpark AI counselors and mini-games.

The product spec is the **Visualized 3.canvas** design canvas (kept outside the repo). Section names
in code comments ("Flow: Account Deletion", "Security: Data Exposure", ...) refer to its nodes.

- **Web app:** Next.js 14 (App Router), Tailwind, shadcn/ui on base-ui. Hosted on Vercel.
- **Backend:** Firebase Auth, Firestore, Cloud Storage and Cloud Functions (`functions/`).
  No Firebase Hosting.
- **AI:** Gemini through Vertex AI, server-side only, using the Functions service account.
- **Search:** Typesense Cloud.
- **Errors:** Sentry.

Security model in one line: clients write almost nothing directly. Every write goes through a callable
Cloud Function, which checks App Check, sign-in, suspension, rate limits and content screening. The
Security Rules (`firestore.rules`, `storage.rules`) deny everything else.

## Environments

Two separate Firebase projects, per the canvas:

| Environment | Firebase project | Vercel |
|---|---|---|
| Development, previews, tests | `super-dev` (today: `super-satashkent`, alias `dev`) | Preview deployments (any branch) |
| Production | `super-prod` (to be created) | Production deployment (`main`) |

Developers never write to production from a laptop. Rules, indexes, Storage rules and functions reach
production only through the `deploy` job in `.github/workflows/ci.yml`, after the tests pass on
`main`. That job stays off until the repository has:

- **Variable** `FIREBASE_PROD_PROJECT`: the production project ID.
- **Secret** `FIREBASE_SERVICE_ACCOUNT_PROD`: a deploy service-account key (JSON) for that project.
- **Optional secrets** `FUNCTIONS_SENTRY_DSN`, `TYPESENSE_HOST`, `TYPESENSE_API_KEY`: written to
  `functions/.env.<project>` at deploy time.

## Configuration

### Web app (Vercel environment variables, one set per environment)

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_FIREBASE_*` (API key, auth domain, project ID, storage bucket, sender ID, app ID) | Firebase web config (public by design) |
| `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` | App Check (reCAPTCHA Enterprise). Without it every callable is rejected. |
| `NEXT_PUBLIC_APPCHECK_DEBUG_TOKEN` | Local development only |
| `NEXT_PUBLIC_TYPESENSE_HOST` / `_PORT` / `_PROTOCOL` | Typesense cluster |
| `NEXT_PUBLIC_TYPESENSE_SEARCH_ONLY_API_KEY` | Search-only key scoped to projects, events, users (see below) |
| `NEXT_PUBLIC_SENTRY_DSN` | Browser and server error tracking (off when unset) |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | Source-map upload at build time (optional) |
| `FIREBASE_SERVICE_ACCOUNT` | Server-only Admin credentials (JSON) for `/api/health`. Never `NEXT_PUBLIC_`. |

### Cloud Functions

- **`functions/.env.<project-id>`:** `SENTRY_DSN`, `TYPESENSE_HOST`, `TYPESENSE_PORT`,
  `TYPESENSE_PROTOCOL`, `TYPESENSE_API_KEY` (admin key, used only by the sync triggers).
- **Secret Manager:** `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ADMIN_CHAT_ID`, used for MindSpark safety
  alerts. Set them with `firebase functions:secrets:set <NAME>`.
- **Vertex AI:** needs no key. Model IDs live in `/config/ai` (System Settings > AI Models).

## Local development

```bash
npm ci && npm ci --prefix functions
npm run dev
```

Use the `dev` project and an App Check debug token (`NEXT_PUBLIC_APPCHECK_DEBUG_TOKEN`, registered
under App Check > Manage debug tokens).

## Tests (the CI gate)

```bash
npm run test:rules          # Firestore / Storage Security Rules
npm run test:integration    # callables and triggers in the emulator
```

- Both run against the Firebase Emulator Suite, which needs Java 21. Vertex AI and Telegram are
  disabled in the emulator.
- Tests that need the content classifier to answer "clean" set `config/emulatorModeration
  { mode: "clear" }`. That switch only works when `FUNCTIONS_EMULATOR` is set.
- **Windows:** if the Firestore emulator exits with "Unable to establish loopback connection", point
  Java at a socket directory without spaces, and give the Functions emulator more time to load:

  ```bash
  JAVA_TOOL_OPTIONS="-Djdk.net.unixdomain.tmpdir=C:\\jsock" FUNCTIONS_DISCOVERY_TIMEOUT=90 npm run test:integration
  ```

## Scripts (`scripts/`)

| Script | What it does |
|---|---|
| `bootstrap-superadmin.mjs` | Grants the first SuperAdmin claim |
| `import-taxonomy.mjs` | Loads `taxonomy.json` into System Settings (add-only) |
| `typesense-setup.mjs` | Creates the Typesense collections, reindexes from Firestore, can mint the search-only key |
| `backfill-moderation-fields.mjs` | Adds `isQuarantined` / `isDeleted` to older posts and comments |
| `seed.mjs` | Development seed data |

## Monitoring

- **Sentry:** errors from the browser, the Next.js server and every Cloud Function.
  - Collects no user data: no user info, cookies, headers, bodies or query strings.
  - In Sentry, alert on new issues, on error spikes (more than 5x baseline in 10 minutes), and on any
    error tagged `function:joinEvent`, `leaveEvent`, `checkInTicket`, `claimUsername` or
    `sendMindsparkMessage`.
- **Uptime:** `GET /api/health` checks Firestore and Typesense.
  - Returns 200 when healthy and 503 when a configured dependency fails.
  - Point UptimeRobot at it with a 5-minute interval.
- **Cost:** Google Cloud budget alerts at 50%, 80% and 100% on Firestore, Functions, Vertex AI and
  Typesense.
- **Audit:** every SuperAdmin action is written to `/auditLog` and kept for 1 year (TTL).

## Backups and recovery (production)

Enable once on `super-prod`:

```bash
gcloud firestore databases update --database='(default)' --enable-pitr --project=super-prod
gcloud firestore backups schedules create --database='(default)' --recurrence=daily --retention=7d --project=super-prod
gcloud firestore backups schedules create --database='(default)' --recurrence=weekly --day-of-week=SUN --retention=14w --project=super-prod
gcloud storage buckets update gs://<media-bucket> --soft-delete-duration=7d
```

- **Point-in-time recovery (7 days)** undoes a bad write or a buggy migration.
- **Scheduled backups** cover anything older.

### Quarterly restore drill

1. List the backups and pick the latest:
   `gcloud firestore backups list --location=<region> --project=super-prod`.
2. Restore it into a scratch project, never into production:
   `gcloud firestore databases restore --source-backup=<backup-name> --destination-database=drill-<date> --project=<scratch-project>`.
3. Spot-check the restored data:
   - counts of `users`, `projects`, `events` and `posts`;
   - one known user's public and private docs;
   - that a recent post is present.
4. Delete the drill database and note the date and the result in the team log.
