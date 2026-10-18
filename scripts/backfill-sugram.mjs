// One-off migration for SUgram threads written before best answers and search: gives every thread
// bestAnswerId (null = unanswered, so the Unanswered list can query it) and searchTerms (its title's
// words, as searchTermsFor in functions/src/index.ts builds them), and recounts each topic's
// threadCount from its visible threads. New threads get these from createPost; the nightly
// recountPostCounters covers the last 30 days.
//
// Usage (needs Firebase Admin credentials, e.g. `gcloud auth application-default login`):
//   node scripts/backfill-sugram.mjs super-satashkent            (preview only)
//   node scripts/backfill-sugram.mjs super-satashkent --apply    (write)
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const projectId = process.argv[2];
const apply = process.argv.includes("--apply");
if (!projectId || projectId.startsWith("--")) {
  console.error("Usage: node scripts/backfill-sugram.mjs <firebase-project-id> [--apply]");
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

async function commit(updates) {
  for (let i = 0; i < updates.length; i += 400) {
    const batch = db.batch();
    updates.slice(i, i + 400).forEach(([ref, fields]) => batch.update(ref, fields));
    await batch.commit();
  }
}

// Threads: only the missing or out-of-date fields are written.
const threads = await db.collection("posts").where("postType", "==", "SUgram").get();
const threadUpdates = [];
let missingAnswer = 0;
let missingTerms = 0;
for (const doc of threads.docs) {
  const data = doc.data();
  const fields = {};
  if (data.bestAnswerId === undefined) { fields.bestAnswerId = null; missingAnswer++; }
  const terms = searchTermsFor(data.title || "");
  if (JSON.stringify(data.searchTerms) !== JSON.stringify(terms)) { fields.searchTerms = terms; missingTerms++; }
  if (Object.keys(fields).length) threadUpdates.push([doc.ref, fields]);
}
if (apply) await commit(threadUpdates);
console.log(`threads: ${threads.size} checked, ${threadUpdates.length} ${apply ? "updated" : "need an update"} `
  + `(${missingAnswer} without bestAnswerId, ${missingTerms} without current searchTerms)`);

// Topics: threadCount = visible threads (not deleted, not held for review).
const topics = await db.collection("topics").get();
const topicUpdates = [];
for (const topic of topics.docs) {
  const visible = threads.docs.filter((d) => d.data().topicId === topic.id && d.data().isDeleted === false && d.data().isQuarantined === false).length;
  if ((topic.data().threadCount || 0) !== visible) {
    topicUpdates.push([topic.ref, { threadCount: visible }]);
    console.log(`  ${topic.data().name || topic.id}: ${topic.data().threadCount || 0} -> ${visible}`);
  }
}
if (apply) await commit(topicUpdates);
console.log(`topics: ${topics.size} checked, ${topicUpdates.length} ${apply ? "updated" : "need an update"}`);
if (!apply) console.log("\nPreview only. Re-run with --apply to write.");
