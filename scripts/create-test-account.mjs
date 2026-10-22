// A sign-in for checking screens on the TEST site (never production): a student account with a
// verified email, so whoever reviews a change can open the real pages. The password is generated
// here and written only to .env.test-account.local (git-ignored); run again to rotate it.
//
// Usage (needs Firebase Admin rights on the project, e.g. gcloud application-default credentials):
//   node scripts/create-test-account.mjs super-satashkent
//
// Then sign in on the test site with the email and password from .env.test-account.local; the app
// sets up the rest (initAccount, username, terms) like for any new student.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const [projectId] = process.argv.slice(2);
if (!projectId) {
  console.error("Usage: node scripts/create-test-account.mjs <firebase-project-id>");
  process.exit(1);
}
if (/prod/i.test(projectId)) {
  console.error("This account is for the test site only.");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const auth = getAuth();

const EMAIL = "qa-student@example.com"; // example.com never receives mail: the email is marked verified instead
const password = randomBytes(18).toString("base64url");

let user;
try {
  user = await auth.getUserByEmail(EMAIL);
  await auth.updateUser(user.uid, { password, emailVerified: true, disabled: false });
  console.log(`Updated ${EMAIL} (new password).`);
} catch (e) {
  if (e.code !== "auth/user-not-found") throw e;
  user = await auth.createUser({ email: EMAIL, password, emailVerified: true, displayName: "SUper QA" });
  console.log(`Created ${EMAIL}.`);
}

writeFileSync(new URL("../.env.test-account.local", import.meta.url), [
  `# Test-site sign-in for checking screens (${projectId}). Git-ignored; rotate with scripts/create-test-account.mjs.`,
  `TEST_ACCOUNT_PROJECT=${projectId}`,
  `TEST_ACCOUNT_EMAIL=${EMAIL}`,
  `TEST_ACCOUNT_PASSWORD=${password}`,
  "",
].join("\n"));
console.log("Saved the sign-in to .env.test-account.local");
