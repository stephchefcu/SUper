// One-off migration: Reflex Tester scores were stored as 1000 - average reaction time (ms) so that
// "higher is better" like the other games. They are now stored as the average in ms, lower is
// better. Converts every student's personal best (users/{uid}.gameScores.reflextester) and the
// leaderboard cache (re-sorted fastest first). Runs once: /config/migrations.reflexMs marks it done,
// because a second run would convert the times back.
//
// Usage (needs Firebase Admin credentials, e.g. `gcloud auth application-default login`):
//   node scripts/migrate-reflex-to-ms.mjs super-satashkent            (preview only)
//   node scripts/migrate-reflex-to-ms.mjs super-satashkent --apply    (write)
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const projectId = process.argv[2];
const apply = process.argv.includes("--apply");
if (!projectId || projectId.startsWith("--")) {
  console.error("Usage: node scripts/migrate-reflex-to-ms.mjs <firebase-project-id> [--apply]");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();
const GAME = "reflextester";
// 1000 - ms; 0 meant "a second or slower", stored as 1000 ms.
const toMs = (old) => Math.max(100, Math.min(1000, 1000 - old)) || 1000;

const marker = db.doc("config/migrations");
if ((await marker.get()).data()?.reflexMs) {
  console.log("Already migrated (config/migrations.reflexMs is set). Nothing to do.");
  process.exit(0);
}

const overrides = (await db.doc("config/games").get()).data()?.[GAME];
if (overrides) console.log(`Note: config/games.${GAME} overrides the limits:`, overrides, "- check they fit milliseconds.");

const users = await db.collection("users").where(`gameScores.${GAME}`, ">=", 0).get();
const updates = users.docs.map((d) => {
  const old = d.get(`gameScores.${GAME}`);
  return { ref: d.ref, old, ms: toMs(old) };
});
updates.forEach((u) => console.log(`  ${u.ref.id}: ${u.old} -> ${u.ms} ms`));

const lbRef = db.doc(`leaderboardCache/${GAME}`);
const lb = (await lbRef.get()).data();
const players = (lb?.topPlayers || []).map((p) => ({ ...p, score: toMs(p.score) })).sort((a, b) => a.score - b.score);
console.log(`Leaderboard: ${players.length} entries, fastest ${players[0]?.score ?? "-"} ms`);

if (apply) {
  const batch = db.batch();
  updates.forEach((u) => batch.update(u.ref, { [`gameScores.${GAME}`]: u.ms }));
  if (lb) batch.update(lbRef, { topPlayers: players, lastUpdated: FieldValue.serverTimestamp() });
  batch.set(marker, { reflexMs: true, reflexMsAt: FieldValue.serverTimestamp() }, { merge: true });
  await batch.commit();
}
console.log(`${updates.length} personal bests ${apply ? "converted" : "to convert"}.`);
if (!apply) console.log("\nPreview only. Re-run with --apply to write.");
