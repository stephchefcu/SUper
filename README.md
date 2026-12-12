# SUper

A platform where high-school students discover, build and showcase extracurriculars: projects and
events with QR ticketing, team sign-up and a moderated community feed.

The product spec is the **Visualized 3.canvas** design canvas (kept outside the repo). Section names
in code comments ("Flow: Account Deletion", "Security: Data Exposure", ...) refer to its nodes.

- **Web app:** Next.js 14 (App Router), Tailwind, shadcn/ui on base-ui. Any Next.js host works
  (the canvas suggests Vercel). The test deployment runs on Firebase App Hosting (`apphosting.yaml`).
- **Backend:** Firebase Auth, Firestore, Cloud Storage and Cloud Functions (`functions/`).
- **AI:** Gemini through Vertex AI, server-side only, using the Functions service account.
- **Search:** Firestore prefix search (`src/lib/search.ts`); no external search service.
- **Errors:** Sentry.

Security model in one line: clients write almost nothing directly. Every write goes through a callable
Cloud Function, which checks App Check, sign-in, suspension, rate limits and content screening. The
Security Rules (`firestore.rules`, `storage.rules`) deny everything else.

## Environments

Two separate Firebase projects, per the canvas:

| Environment | Firebase project | Web app |
|---|---|---|
| Development, tests | `super-dev` (today: `super-satashkent`, alias `dev`) | Test deployment: App Hosting backend `super-test`, https://super-test--super-satashkent.us-central1.hosted.app |
| Production | `super-prod` (to be created) | Main host, chosen at handover |

Setting up production, step by step: [docs/PRODUCTION.md](docs/PRODUCTION.md). Production deploys only from the
`production` branch (CI job `deploy-production`); `main` keeps deploying to the test site.

### Test deployment (Firebase App Hosting)

```bash
npx firebase deploy --only firestore:rules,firestore:indexes,storage,functions --project dev
npx firebase deploy --only apphosting --project dev
```

- `apphosting.yaml` holds the public web config. Server-side Admin access uses the App Hosting
  runtime service account, so no `FIREBASE_SERVICE_ACCOUNT` is needed there.
- Any new web domain must be added in two places, or sign-in and every callable fail on it:
  - Firebase Auth > Settings > Authorized domains;
  - the reCAPTCHA Enterprise key's allowed domains.

### Production location: put everything in Europe

Most users are in Central Asia. The test project's Firestore is in `nam5` (USA), so every read crosses
the Atlantic (about 0.25 s per round trip from Tashkent). A database's location can't be changed later,
so choose it when creating `super-prod`:

- **Firestore:** `eur3` (Europe multi-region) or `europe-west3` (Frankfurt).
- **Cloud Storage bucket:** the same region.
- **App Hosting backend:** `europe-west4` (or the host the team picks, in Europe).
- **Cloud Functions:** they default to `us-central1`. Set one region in code, e.g. add
  `.region('europe-west3')` to every function (or wrap `functions` in `functions/src/core.ts`), and
  call `getFunctions(app, 'europe-west3')` in `src/lib/firebase.ts`.
- **Cold starts:** nothing is kept warm (`minInstances: 0` in `apphosting.yaml` and on every function),
  because an idle warm instance is billed all month (about $8–10 for the website alone). The first visit
  after a quiet period waits for a cold start (about 28 s measured).

Developers never write to production from a laptop. Rules, indexes, Storage rules and functions reach
production only through the `deploy` job in `.github/workflows/ci.yml`, after the tests pass on
`main`. That job stays off until the repository has:

- **Variable** `FIREBASE_PROD_PROJECT`: the production project ID.
- **Secret** `FIREBASE_SERVICE_ACCOUNT_PROD`: a deploy service-account key (JSON) for that project.
- **Optional secret** `FUNCTIONS_SENTRY_DSN`: added to `functions/.env.<project>` at deploy time when
  that file doesn't set `SENTRY_DSN` (the test project's committed file is kept as is).

Until `super-prod` exists, `FIREBASE_PROD_PROJECT` can be `super-satashkent`, so every merge to `main`
deploys the test backend; deploy runs wait for each other instead of colliding. The web app is
separate: App Hosting rolls out `main` by itself once the backend is connected to the repository
(Firebase console > App Hosting > `super-test` > Settings > Deployment).

## Configuration

### Web app (host environment variables, one set per environment)

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_FIREBASE_*` (API key, auth domain, project ID, storage bucket, sender ID, app ID) | Firebase web config (public by design) |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | The site's own domain (e.g. `super.example.org`), not `*.firebaseapp.com`: Google sign-in's helper pages are proxied there (`/__/auth`, see `next.config.mjs`), which phones need. For each environment, add `https://<domain>/__/auth/handler` to the authorized redirect URIs of the OAuth web client (Google Cloud console > APIs & Services > Credentials > Web client (auto created by Google Service)) and the domain to Firebase Auth > Settings > Authorized domains. |
| `NEXT_PUBLIC_SITE_URL` | The site's full address (`https://…`), for link previews on Telegram, Instagram and others. |
| `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` | App Check (reCAPTCHA Enterprise). Without it every callable is rejected. |
| `NEXT_PUBLIC_APPCHECK_DEBUG_TOKEN` | Local development only |
| `NEXT_PUBLIC_SENTRY_DSN` | Browser and server error tracking (off when unset) |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | Source-map upload at build time (optional) |
| `FIREBASE_SERVICE_ACCOUNT` | Server-only Admin credentials (JSON) for `/api/health` and the Terms/Privacy pages. Never `NEXT_PUBLIC_`. Not needed on App Hosting or Cloud Run. |

### Cloud Functions

- **`functions/.env.<project-id>`:** `SENTRY_DSN` (not secret).
- **Secret Manager:** `TELEGRAM_BOT_TOKEN`, used by the SUper Telegram bot. Set it with
  `firebase functions:secrets:set TELEGRAM_BOT_TOKEN`. (`TELEGRAM_ADMIN_CHAT_ID` was only used by
  MindSpark safety alerts and is no longer needed.)
- **Vertex AI:** needs no key. Model IDs live in `/config/ai` (System Settings > AI Models).

## Local development

```bash
npm ci && npm ci --prefix functions
npm run dev
```

Use the `dev` project and an App Check debug token (`NEXT_PUBLIC_APPCHECK_DEBUG_TOKEN`, registered
under App Check > Manage debug tokens).

### Fully local (emulators, no cloud project)

```bash
npm run emulators         # builds functions, starts Auth/Firestore/Functions/Storage/Hosting on demo-super
npm run seed:emulators    # demo users, projects, events and posts
```

Then run `npm run dev` with `NEXT_PUBLIC_USE_EMULATORS=true` in `.env.local`. The seeded accounts and
their password are at the top of `scripts/emulator-seed.mjs`. The AI screening of posts and images
doesn't run here, because the emulator has no Vertex AI.

### SU (the Telegram bot and Mini App)

Before SUper launches, students use SU only: the bot (SUper's bot, `functions/src/su.ts`)
and its Mini App (`hosting/su`, served at su-satashkent.web.app, a Hosting site of the test
project; `/api/**` goes to the `suApi` function). SUper's own Telegram messages are off
(`SUPER_TELEGRAM_MESSAGES` in `functions/src/telegram.ts`), and nothing in SU names SUper.

To try it locally in real Telegram, use a separate dev bot (never the real one): make one in
@BotFather, put `SU_DEV_BOT_TOKEN=<its token>` in `functions/.env.demo-su-dev` (not committed), then
run `npm run bot:dev` (add `-- --alt-ports` if `npm run emulators` is already running). It starts the
emulators as their own project (`demo-su-dev`, so the dev bot never reaches the integration tests), opens
a temporary https address for the Mini App if `cloudflared` is installed (Telegram needs https), and
passes the dev bot's messages to the local bot. The first person to message the dev bot becomes an SU
admin there; adding the dev bot to a test channel as an admin makes it the channel check's channel
(restart to apply). Without Telegram, the Mini App also runs in a browser at
http://127.0.0.1:5050/app/?dev=<a Telegram id> (the `dev` part works only in the emulator).

Settings (functions env files): `SU_CHANNEL` is the channel students join before a sign-up or
check-in counts (default `@SATashkent_SU`; the bot must be an admin there; a private channel is its id,
with its invite link in `SU_CHANNEL_URL`). `SU_QR_OPENS_APP=on` makes the live QR open the Mini App straight away, once the bot
has a main Mini App in BotFather; otherwise it opens the chat with an I came button. In the emulator
without a dev bot, `emulator/suChannel { members: [telegram ids] }` stands in for the channel.

Who runs what: SU admins are SUper's SuperAdmins (everything, plus 🏷 Clubs and leaders and 📍 Branches in
the bot). A club leader is a `Leader` member of an SU club, added by opening the invite link an admin
gets from the club's page in the bot; leaders create and run only their own clubs' events. Students can
also ask to start a club (🏷 Start a club): SU admins get Approve / Decline in the bot (and 📥 Requests in
🏷 Clubs and leaders), and approving makes the club with the student as its leader.
Someone who already has a SUper account and starts the bot gets a bot account first; when they connect
that Telegram in SUper's Settings, the bot account's sign-ups, check-ins, clubs and requests move into their
SUper account and the bot account is deleted (only if it was never set up on the website).

SU events and club meetings: an SU admin can make an **SU event** (⭐ in the bot's club step, "SU event" in the
Mini App's form): no club, open to everyone (guests from other schools too, after joining the channel), hosted by
one "Student Union" project (`suHost: true`, not an SU club, made on first use). Anything a club leader makes is a
**club meeting** (for SATashkent students). Both are on Sundays: the bot reads a bare time like `14:00` as the next
Sunday, and the Mini App starts its date at the next Sunday 14:00 (both can still be changed). Events carry
`suKind: 'event' | 'club'` (older ones count as club). Every event has a sign-up link
(`t.me/<bot>?start=r<eventId>`): the bot sends it after saving and on 🔗 Sign-up link in the event's card, and the
Mini App's live screen has Share sign-up link (Telegram's share sheet, and copied).

Reports: 📊 Reports in the bot and the Mini App (this or last week or month; admins see every club,
leaders their own). The bot sends last week's on Monday from 09:00 and last month's on the 1st from
09:00 (Tashkent), from the same 10-minute job as the reminders; `suReports/{week-… | month-…}` marks one
as sent.

## Tests (the CI gate)

```bash
npm run test:rules          # Firestore / Storage Security Rules
npm run test:integration    # callables and triggers in the emulator
```

- Both run against the Firebase Emulator Suite, which needs Java 21. Vertex AI and Telegram are
  disabled in the emulator.
- Tests that need the content classifier to answer "clean" set `config/emulatorModeration
  { mode: "clear" }`. That switch only works when `FUNCTIONS_EMULATOR` is set.
- `test:integration` runs in three emulator sessions (`callables.test.mjs`, `callables-2.test.mjs`,
  `callables-3.test.mjs`; shared seed helpers in `fixtures.mjs`). The Functions emulator keeps a
  Node worker per function it has run and never frees them; with the whole suite in one session
  CI was killed at about 90 workers ("The operation was canceled"). Each part now starts under 50
  functions. New tests go in part 3; if a part grows past ~65 functions, split it again. Each test
  has a 2-minute limit, so a stalled test fails with its name.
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
| `backfill-moderation-fields.mjs` | Adds `isQuarantined` / `isDeleted` to older posts and comments |
| `seed.mjs` | Development seed data |
| `su-dev-bot.mjs` | `npm run bot:dev`: SU in real Telegram through a dev bot, against the emulators |

## Monitoring

- **Sentry:** errors from the browser, the Next.js server and every Cloud Function.
  - Collects no user data: no user info, cookies, headers, bodies or query strings.
  - In Sentry, alert on new issues, on error spikes (more than 5x baseline in 10 minutes), and on any
    error tagged `function:joinEvent`, `leaveEvent`, `checkInTicket` or `claimUsername`.
- **Uptime:** `GET /api/health` checks Firestore.
  - Returns 200 when healthy and 503 when a configured dependency fails.
  - Test site: a Cloud Monitoring uptime check calls it every 5 minutes; the alert policy "SUper test
    site is down" emails when it fails from 2+ regions for 10 minutes. Repeat both for production.
- **Cost:** budget "SUper (super-satashkent) monthly", $10, emails at 50%, 80%, 100% and on a
  forecast over 100%.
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
