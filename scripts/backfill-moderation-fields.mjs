// One-off migration: adds isDeleted: false / isQuarantined: false to posts and comments that were
// created before those fields existed. Feed queries filter on both fields, and Firestore skips
// documents where a filtered field is missing, so without this older content disappears.
// Only MISSING fields are added; existing values are never changed.
//
// Usage (needs Firebase Admin credentials, e.g. `gcloud auth application-default login`):
//   node scripts/backfill-moderation-fields.mjs super-satashkent            (preview only)
//   node scripts/backfill-moderation-fields.mjs super-satashkent --apply    (write)
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const projectId = process.argv[2];
const apply = process.argv.includes("--apply");
if (!projectId || projectId.startsWith("--")) {
  console.error("Usage: node scripts/backfill-moderation-fields.mjs <firebase-project-id> [--apply]");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();

async function backfill(label, query) {
  const snap = await query.get();
  const updates = [];
  for (const doc of snap.docs) {
    const data = doc.data();
    const patch = {};
    if (data.isDeleted === undefined) patch.isDeleted = false;
    if (data.isQuarantined === undefined) patch.isQuarantined = false;
    if (Object.keys(patch).length) updates.push([doc.ref, patch]);
  }
  if (apply) {
    for (let i = 0; i < updates.length; i += 400) {
      const batch = db.batch();
      updates.slice(i, i + 400).forEach(([ref, patch]) => batch.update(ref, patch));
      await batch.commit();
    }
  }
  console.log(`${label}: ${snap.size} checked, ${updates.length} ${apply ? "updated" : "need an update"}`);
}

await backfill("posts", db.collection("posts"));
await backfill("comments", db.collectionGroup("comments"));
if (!apply) console.log("\nPreview only. Re-run with --apply to write.");
