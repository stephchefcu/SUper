// One-off migration for SUgram topics: creates the General topic, puts every existing thread
// (postType "SUgram", formerly Community's Discussions) without a topic into General, and recounts
// each topic's threadCount. With --starters it also creates a few starter topics. Safe to re-run;
// run it after deploying the functions (onThreadWrite keeps the counts).
//
// Usage (needs Firebase Admin credentials, e.g. `gcloud auth application-default login`):
//   node scripts/migrate-sugram-topics.mjs super-satashkent                       (preview only)
//   node scripts/migrate-sugram-topics.mjs super-satashkent --apply               (write)
//   node scripts/migrate-sugram-topics.mjs super-satashkent --apply --starters    (write + starter topics)
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const projectId = process.argv[2];
const apply = process.argv.includes("--apply");
const starters = process.argv.includes("--starters");
if (!projectId || projectId.startsWith("--")) {
  console.error("Usage: node scripts/migrate-sugram-topics.mjs <firebase-project-id> [--apply] [--starters]");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();

// Same colors as TOPIC_COLORS in functions/src/index.ts.
const TOPICS = [
  { id: "general", name: "General", description: "Anything that doesn't fit another topic.", color: "#44474F" },
  ...(starters ? [
    { id: "universities", name: "Universities & admissions", description: "Choosing universities, applications, essays and scholarships.", color: "#5E3F8C" },
    { id: "exams", name: "SAT & exams", description: "SAT, IELTS, TOEFL, AP: prep, scores and tips.", color: "#34489E" },
    { id: "majors", name: "Majors & careers", description: "What to study and where it leads.", color: "#1F6B52" },
    { id: "projects-clubs", name: "Projects & clubs", description: "Running a project or club, finding ideas and people.", color: "#1B6468" },
    { id: "coding", name: "Coding & tech", description: "Programming, robotics, AI and building things.", color: "#9A5A1A" },
  ] : []),
];

async function commit(ops) {
  if (!apply) return;
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    ops.slice(i, i + 400).forEach((op) => op(batch));
    await batch.commit();
  }
}

// 1. Topics
const created = [];
for (const t of TOPICS) {
  const ref = db.collection("topics").doc(t.id);
  if ((await ref.get()).exists) continue;
  created.push((b) => b.set(ref, {
    name: t.name, nameKey: t.name.toLowerCase(), description: t.description, color: t.color,
    approvalStatus: "Approved", archived: false, createdBy: "migration", threadCount: 0, lastThreadAt: null,
    createdAt: FieldValue.serverTimestamp(), approvedAt: FieldValue.serverTimestamp(), approvedBy: "migration",
  }));
}
await commit(created);
console.log(`topics: ${created.length} ${apply ? "created" : "to create"} (${TOPICS.map((t) => t.id).join(", ")})`);

// 2. Threads without a topic go to General
const threads = await db.collection("posts").where("postType", "==", "SUgram").get();
const moves = threads.docs.filter((d) => !d.data().topicId)
  .map((d) => (b) => b.update(d.ref, { topicId: "general", topicName: "General" }));
await commit(moves);
console.log(`threads: ${threads.size} checked, ${moves.length} ${apply ? "moved" : "to move"} into General`);

// 3. threadCount: threads anyone can see (not deleted, not held for review). Moving threads fires
// onThreadWrite, which counts them itself, so a run that moved threads leaves the counting to it
// (deploy the functions first). Run the script again afterwards: with nothing to move, it checks
// and fixes the counts.
if (moves.length) {
  console.log("counts: left to onThreadWrite for the threads just moved; re-run in a minute to check them");
} else {
  const counts = new Map();
  for (const d of threads.docs) {
    const t = d.data();
    if (!t.isDeleted && !t.isQuarantined) counts.set(t.topicId, (counts.get(t.topicId) || 0) + 1);
  }
  const topics = await db.collection("topics").get();
  const recounts = topics.docs.filter((d) => (d.data().threadCount || 0) !== (counts.get(d.id) || 0))
    .map((d) => (b) => b.update(d.ref, { threadCount: counts.get(d.id) || 0 }));
  await commit(recounts);
  console.log(`counts: ${recounts.length} ${apply ? "fixed" : "to fix"}`);
}
if (!apply) console.log("\nPreview only. Re-run with --apply to write.");
