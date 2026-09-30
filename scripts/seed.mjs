// Seeds the reference collections taxonomy_activities and taxonomy_universities from
// public/seed_data with the Admin SDK (clients can no longer write these collections).
//
// Usage (needs credentials with Firestore write access on the target project):
//   GOOGLE_APPLICATION_CREDENTIALS=path/to/service-account.json \
//     node scripts/seed.mjs super-dev
//
// Safe to re-run: a collection that already has documents is skipped unless you pass --force
// (which deletes it and seeds it again).
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const projectId = process.argv[2];
const force = process.argv.includes("--force");
if (!projectId || projectId.startsWith("--")) {
  console.error("Usage: node scripts/seed.mjs <firebase-project-id> [--force]");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();

const readSeed = (name) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../public/seed_data/${name}`, import.meta.url)), "utf-8"));

async function seedCollection(collectionName, items) {
  const ref = db.collection(collectionName);
  const existing = await ref.limit(1).get();
  if (!existing.empty) {
    if (!force) {
      console.log(`${collectionName}: already has data, skipped (use --force to replace it).`);
      return;
    }
    await db.recursiveDelete(ref);
    console.log(`${collectionName}: cleared.`);
  }
  for (let i = 0; i < items.length; i += 400) {
    const batch = db.batch();
    items.slice(i, i + 400).forEach((item) => batch.set(ref.doc(), item));
    await batch.commit();
  }
  console.log(`${collectionName}: seeded ${items.length} documents.`);
}

await seedCollection("taxonomy_activities", readSeed("activities_seed.json"));
await seedCollection("taxonomy_universities", readSeed("universities_seed.json"));
console.log(`Seeding finished on ${projectId}.`);
