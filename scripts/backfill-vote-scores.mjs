// One-off migration: adds score (upvotes minus downvotes) to posts written before it existed.
// SUgram's Top sort orders by score, and Firestore leaves out documents without the field.
// onPostVote keeps it up to date from now on.
//
// Usage (needs Firebase Admin credentials, e.g. `gcloud auth application-default login`):
//   node scripts/backfill-vote-scores.mjs super-satashkent            (preview only)
//   node scripts/backfill-vote-scores.mjs super-satashkent --apply    (write)
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const projectId = process.argv[2];
const apply = process.argv.includes("--apply");
if (!projectId || projectId.startsWith("--")) {
  console.error("Usage: node scripts/backfill-vote-scores.mjs <firebase-project-id> [--apply]");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();

const posts = await db.collection("posts").get();
const updates = posts.docs
  .map((d) => [d.ref, (d.data().upvotes || 0) - (d.data().downvotes || 0), d.data().score])
  .filter(([, score, current]) => current !== score);
if (apply) {
  for (let i = 0; i < updates.length; i += 400) {
    const batch = db.batch();
    updates.slice(i, i + 400).forEach(([ref, score]) => batch.update(ref, { score }));
    await batch.commit();
  }
}
console.log(`posts: ${posts.size} checked, ${updates.length} ${apply ? "updated" : "need a score"}`);
if (!apply) console.log("\nPreview only. Re-run with --apply to write.");
