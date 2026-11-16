// One-off migration for privacy settings and contacts: social links move from the public profile to
// /private/account.externalLinks, and the public profile keeps only what the (default) privacy
// settings show to all students: links for contacts only, so the public copy becomes empty;
// hasLinks (profile completion) and isDiscoverable are set. Accounts that already have privacy
// settings are left alone. Mirrors privacyOf / publicMirror in functions/src/people.ts.
//
// Usage (needs Firebase Admin credentials, e.g. `gcloud auth application-default login`):
//   node scripts/backfill-contact-privacy.mjs super-satashkent            (preview only)
//   node scripts/backfill-contact-privacy.mjs super-satashkent --apply    (write)
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const projectId = process.argv[2];
const apply = process.argv.includes("--apply");
if (!projectId || projectId.startsWith("--")) {
  console.error("Usage: node scripts/backfill-contact-privacy.mjs <firebase-project-id> [--apply]");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();

const DEFAULT_PRIVACY = { links: "connections", discoverable: true, showCity: false, contactRequests: "everyone" };

const users = await db.collection("users").get();
const updates = [];
for (const user of users.docs) {
  const profile = user.data();
  if (profile.isDeleted) continue;
  const accountRef = db.doc(`users/${user.id}/private/account`);
  const account = (await accountRef.get()).data();
  if (!account || account.privacy) continue; // no account doc yet, or already migrated
  const links = Object.fromEntries(Object.entries(account.externalLinks || profile.externalLinks || {})
    .filter(([, v]) => typeof v === "string" && v));
  updates.push({ user, accountRef, links });
}

if (apply) {
  for (let i = 0; i < updates.length; i += 200) {
    const batch = db.batch();
    for (const { user, accountRef, links } of updates.slice(i, i + 200)) {
      batch.set(accountRef, { privacy: DEFAULT_PRIVACY, externalLinks: links }, { merge: true });
      batch.update(user.ref, { externalLinks: {}, hasLinks: Object.keys(links).length > 0, isDiscoverable: true, place: null });
    }
    await batch.commit();
  }
}
const withLinks = updates.filter((u) => Object.keys(u.links).length > 0).length;
console.log(`${users.size} profiles checked; ${updates.length} ${apply ? "migrated" : "to migrate"} (${withLinks} with social links made contacts-only).`);
if (!apply) console.log("\nPreview only. Re-run with --apply to write.");
