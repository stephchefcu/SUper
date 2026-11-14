# Production setup

The test site (`super-satashkent`) keeps getting every merge to `main`. Production is a separate
Firebase project that only gets what is merged into the `production` branch. Steps marked **you**
need the project owner (billing, accounts, secrets); the rest can be done by whoever maintains the code.

## 1. Create the project (you)

1. Firebase console > Add project, e.g. `super-prod`. Turn on the **Blaze** plan (billing).
2. **Firestore:** create the database in **`eur3`** (Europe), Native mode. The location can't be
   changed later; Europe is about half the round trip from Tashkent compared with the test site's USA.
3. **Storage:** create the default bucket in the same area (e.g. `europe-west3`).
4. **Authentication:** turn on Email/Password and Google.
5. **Web app:** Project settings > Your apps > Add app > Web (no Firebase Hosting needed).
6. **Vertex AI:** enable the Vertex AI API (content and image screening use Gemini through it).

## 2. Domain and sign-in (you)

1. Pick the domain (e.g. `super.satashkent.uz`).
2. **reCAPTCHA Enterprise:** create a website key for the domain (Google Cloud > Security > reCAPTCHA).
3. **App Check:** register the web app with that key, then enforce it for Firestore, Storage and Functions.
4. **Authorized domains:** Firebase Auth > Settings > add the domain.
5. **Google sign-in:** Google Cloud > APIs & Services > Credentials > Web client (auto created by Google
   Service) > add `https://<domain>/__/auth/handler` to the authorized redirect URIs.

## 3. Telegram bot for production (you)

A bot can deliver its messages to only one website, so production needs its **own bot**:

1. In @BotFather: `/newbot` (e.g. `@super_uz_bot`), then `/setdomain` to the production domain.
2. Add the bot to the admin alert group and note the group's chat id.
3. Store both as secrets (you type them at the prompt; they never go in the repo or the chat):

   ```bash
   npx firebase functions:secrets:set TELEGRAM_BOT_TOKEN --project super-prod
   npx firebase functions:secrets:set TELEGRAM_ADMIN_CHAT_ID --project super-prod
   ```

The webhook registers itself the first time someone connects Telegram.

## 4. Settings in the repo

```bash
node scripts/setup-production.mjs super-prod --site https://<domain> --recaptcha <site key> --bot <bot username>
```

It writes `apphosting.production.yaml` (web settings, one warm server),
`functions/.env.super-prod` (site address, bot, functions region `europe-west3`) and the `prod`
alias in `.firebaserc`. Review and merge these like any other change.

## 5. Deploys

1. **Deploy account (you):** Google Cloud > IAM > Service accounts > create `github-deploy` with
   Firebase Admin, Cloud Functions Admin, Service Account User, Secret Manager Secret Accessor and Cloud
   Scheduler Admin; create a JSON key.
2. **GitHub (you):** repository Settings > Secrets and variables > Actions:
   - variable `FIREBASE_PRODUCTION_PROJECT` = `super-prod`
   - secret `FIREBASE_SERVICE_ACCOUNT_PRODUCTION` = the JSON key
   - optional: Settings > Environments > `production-live` > Required reviewers, so every production
     deploy waits for an approval.
3. **App Hosting (you):** Firebase console > App Hosting > Create backend, region `europe-west4`,
   connect `stephchefcu/SUper`, **live branch `production`**, then in the backend's settings set
   **Environment name** to `production` (that's what loads `apphosting.production.yaml`). Add the
   custom domain there and follow its DNS instructions.
4. **Sentry source maps (optional):** `npx firebase apphosting:secrets:set sentry-auth-token --project super-prod`.
5. **Telegram sign-in permission (you):** the functions sign Telegram sign-in tokens, which needs:

   ```bash
   gcloud iam service-accounts add-iam-policy-binding super-prod@appspot.gserviceaccount.com --member="serviceAccount:super-prod@appspot.gserviceaccount.com" --role="roles/iam.serviceAccountTokenCreator" --project=super-prod
   ```

## 6. First release

```bash
git switch -c production origin/main
git push -u origin production
```

CI runs the tests and deploys rules, indexes (with the TTL policies), Storage rules and functions;
App Hosting builds the site from the same branch. After that, **a release is merging `main` into
`production`** (a pull request into `production`).

## 7. First data

1. Sign up on the production site with the first admin's account, then
   `GOOGLE_APPLICATION_CREDENTIALS=<key> node scripts/bootstrap-superadmin.mjs <email> super-prod`.
2. `node scripts/import-taxonomy.mjs super-prod --apply` (majors, skills, universities).
3. In the admin portal: Terms and Privacy (Legal), helplines (Settings > Safety), the moderation word list.
4. Backups and point-in-time recovery: the `gcloud firestore` commands under "Backups" in the README.
5. Uptime check on `https://<domain>/api/health` (Cloud Monitoring), as on the test site.

Never use the App Check debug token or the test account script on production.
