// Imports scripts/taxonomy.json into settings/global (the five System Settings lists).
// ADD-ONLY: existing active items are kept, retired items are never reactivated, nothing is removed.
// Writes one /auditLog entry, like the adminUpdateTaxonomy callable does for single changes.
//
// Usage (needs Firebase Admin credentials, e.g. `gcloud auth application-default login`):
//   node scripts/import-taxonomy.mjs super-satashkent            (preview only)
//   node scripts/import-taxonomy.mjs super-satashkent --apply    (write)
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const LISTS = ["projectCategories", "eventTags", "majors", "skills", "universities"];
const projectId = process.argv[2];
const apply = process.argv.includes("--apply");
if (!projectId || projectId.startsWith("--")) {
  console.error("Usage: node scripts/import-taxonomy.mjs <firebase-project-id> [--apply]");
  process.exit(1);
}

const wanted = JSON.parse(readFileSync(fileURLToPath(new URL("./taxonomy.json", import.meta.url)), "utf-8"));
initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();
const ref = db.doc("settings/global");

const summary = await db.runTransaction(async (t) => {
  const current = (await t.get(ref)).data() || {};
  const update = {};
  const added = {};
  for (const list of LISTS) {
    const active = [...(current[list] || [])];
    const retired = new Set(current.retired?.[list] || []);
    const toAdd = (wanted[list] || [])
      .map((v) => String(v).trim())
      .filter((v) => v && v.length <= 100 && !active.includes(v) && !retired.has(v));
    added[list] = [...new Set(toAdd)];
    if (added[list].length) update[list] = [...active, ...added[list]];
  }
  if (apply && Object.keys(update).length) t.set(ref, update, { merge: true });
  return added;
});

for (const list of LISTS) console.log(`${list}: +${summary[list].length}`);
if (!apply) {
  console.log("\nPreview only. Re-run with --apply to write.");
} else {
  await db.collection("auditLog").add({
    adminId: "import-taxonomy-script",
    action: "importTaxonomy",
    targetType: "taxonomy",
    targetId: "settings/global",
    metadata: Object.fromEntries(LISTS.map((l) => [l, summary[l].length])),
    timestamp: FieldValue.serverTimestamp(),
    expireAt: Timestamp.fromMillis(Date.now() + 365 * 24 * 3600e3),
  });
  console.log(`\nImported into ${projectId}.`);
}
