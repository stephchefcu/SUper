// One-off migration: adds searchTerms to projects, events and users written before global search used
// them. New and edited docs get theirs from the indexProjectSearch / indexEventSearch / indexUserSearch
// triggers; this builds the same terms (searchTermsFor in functions/src/search.ts) for everything else.
//
// Usage (needs Firebase Admin credentials, e.g. `gcloud auth application-default login`):
//   node scripts/backfill-search-terms.mjs super-satashkent            (preview only)
//   node scripts/backfill-search-terms.mjs super-satashkent --apply    (write)
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const projectId = process.argv[2];
const apply = process.argv.includes("--apply");
if (!projectId || projectId.startsWith("--")) {
  console.error("Usage: node scripts/backfill-search-terms.mjs <firebase-project-id> [--apply]");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();

function searchTermsFor(...texts) {
  const terms = new Set();
  for (const text of texts) {
    if (typeof text !== "string") continue;
    const words = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    for (const word of words) {
      for (let n = 1; n <= Math.min(word.length, 15); n++) terms.add(word.slice(0, n));
    }
  }
  return [...terms].slice(0, 300);
}

async function backfill(collection, fields) {
  const snap = await db.collection(collection).get();
  const updates = [];
  for (const doc of snap.docs) {
    const data = doc.data();
    const terms = searchTermsFor(...fields.map((f) => data[f]));
    if (JSON.stringify(data.searchTerms) !== JSON.stringify(terms)) updates.push([doc.ref, terms]);
  }
  if (apply) {
    for (let i = 0; i < updates.length; i += 400) {
      const batch = db.batch();
      updates.slice(i, i + 400).forEach(([ref, terms]) => batch.update(ref, { searchTerms: terms }));
      await batch.commit();
    }
  }
  console.log(`${collection}: ${snap.size} checked, ${updates.length} ${apply ? "updated" : "need an update"}`);
}

await backfill("projects", ["name"]);
await backfill("events", ["title"]);
await backfill("users", ["fullName", "username"]);
if (!apply) console.log("\nPreview only. Re-run with --apply to write.");
