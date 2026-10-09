// Rebuilds every game's leaderboard cache (/leaderboardCache/{gameId}.topPlayers, top 50) from the
// students' personal bests (users/{uid}.gameScores), the source of truth. Suspended, pending-deletion
// and deleted accounts are left out. Safe to run any time; it only rewrites the caches.
// Use it after a cache drifted, e.g. accounts suspended before unsuspend restored their entries.
//
// Usage (needs Firebase Admin credentials, e.g. `gcloud auth application-default login`):
//   node scripts/rebuild-leaderboards.mjs super-satashkent            (preview only)
//   node scripts/rebuild-leaderboards.mjs super-satashkent --apply    (write)
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const projectId = process.argv[2];
const apply = process.argv.includes("--apply");
if (!projectId || projectId.startsWith("--")) {
  console.error("Usage: node scripts/rebuild-leaderboards.mjs <firebase-project-id> [--apply]");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();
// Keep in step with GAME_LIMITS in functions/src/index.ts (lowerIsBetter: a time, fastest first).
const GAMES = { snake: false, pixelsprint: false, grid2048: false, brainmatch: false, reflextester: true, wordsprint: false };

for (const [gameId, lowerIsBetter] of Object.entries(GAMES)) {
  const users = await db.collection("users").where(`gameScores.${gameId}`, ">", 0).get();
  const players = users.docs
    .filter((d) => !d.get("isSuspended") && !d.get("isPendingDeletion") && !d.get("isDeleted"))
    .map((d) => ({ userId: d.id, username: d.get("username") || "student", avatarUrl: d.get("avatarUrl") || "", score: d.get("gameScores")[gameId] }))
    .sort((a, b) => (lowerIsBetter ? a.score - b.score : b.score - a.score))
    .slice(0, 50);
  const ref = db.doc(`leaderboardCache/${gameId}`);
  const before = new Set(((await ref.get()).data()?.topPlayers || []).map((p) => p.userId));
  const added = players.filter((p) => !before.has(p.userId)).map((p) => `@${p.username}`);
  console.log(`${gameId}: ${players.length} on the board${added.length ? `, added ${added.join(", ")}` : ""}`);
  if (apply) await ref.set({ gameId, topPlayers: players, lastUpdated: FieldValue.serverTimestamp() });
}
if (!apply) console.log("\nPreview only. Re-run with --apply to write.");
