// Creates the Typesense collections (canvas: Architecture: Search Engine) and rebuilds them from
// Firestore. Only public fields of eligible documents are indexed, the same shapes the sync
// functions in functions/src/index.ts write (keep the two in sync).
//
// Usage (Firebase Admin credentials, e.g. `gcloud auth application-default login`, and the Typesense
// ADMIN key, which never goes into the web app):
//   TYPESENSE_HOST=xyz.a1.typesense.net TYPESENSE_API_KEY=<admin key> \
//     node scripts/typesense-setup.mjs <firebase-project-id> [--recreate] [--create-search-key]
//
//   --recreate           drop and recreate the collections first (schema changes)
//   --create-search-key  print a new search-only key scoped to these collections, for
//                        NEXT_PUBLIC_TYPESENSE_SEARCH_ONLY_API_KEY in Vercel
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import Typesense from "typesense";

const projectId = process.argv[2];
if (!projectId || projectId.startsWith("--") || !process.env.TYPESENSE_HOST || !process.env.TYPESENSE_API_KEY) {
  console.error("Usage: TYPESENSE_HOST=... TYPESENSE_API_KEY=<admin key> node scripts/typesense-setup.mjs <firebase-project-id> [--recreate] [--create-search-key]");
  process.exit(1);
}
const recreate = process.argv.includes("--recreate");

const client = new Typesense.Client({
  nodes: [{
    host: process.env.TYPESENSE_HOST,
    port: Number(process.env.TYPESENSE_PORT || 443),
    protocol: process.env.TYPESENSE_PROTOCOL || "https",
  }],
  apiKey: process.env.TYPESENSE_API_KEY,
  connectionTimeoutSeconds: 10,
});
initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();

const searchText = (html, max) =>
  String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

const COLLECTIONS = [
  {
    schema: {
      name: "projects",
      fields: [
        { name: "name", type: "string" },
        { name: "description", type: "string", optional: true },
        { name: "category", type: "string", facet: true, optional: true },
        { name: "isRecruiting", type: "bool", optional: true },
        { name: "memberCount", type: "int32", optional: true },
      ],
    },
    source: "projects",
    eligible: (d) => d.approvalStatus === "Approved",
    toDoc: (id, d) => ({
      id, name: d.name || "", description: searchText(d.description, 2000), category: d.category || "",
      isRecruiting: !!d.isRecruiting, memberCount: d.memberCount || 0,
    }),
  },
  {
    schema: {
      name: "events",
      fields: [
        { name: "title", type: "string" },
        { name: "location", type: "string", optional: true },
        { name: "category", type: "string", facet: true, optional: true },
        { name: "tags", type: "string[]", facet: true, optional: true },
        { name: "startDateTime", type: "int64", optional: true },
      ],
    },
    source: "events",
    eligible: (d) => d.approvalStatus === "Approved" && d.status !== "Cancelled",
    toDoc: (id, d) => ({
      id, title: d.title || "", category: d.category || "", location: d.location || "",
      tags: Array.isArray(d.tags) ? d.tags : [], startDateTime: d.startDateTime?.toMillis?.() ?? 0,
    }),
  },
  {
    schema: {
      name: "users",
      fields: [
        { name: "username", type: "string" },
        { name: "fullName", type: "string", optional: true },
      ],
    },
    source: "users",
    eligible: (d) => !d.isSuspended && !d.isPendingDeletion && !d.isDeleted && !!d.username,
    toDoc: (id, d) => ({ id, fullName: d.fullName || "", username: d.username || "" }),
  },
];

for (const { schema, source, eligible, toDoc } of COLLECTIONS) {
  if (recreate) {
    await client.collections(schema.name).delete().catch(() => {});
  }
  try {
    await client.collections(schema.name).retrieve();
  } catch {
    await client.collections().create(schema);
    console.log(`created collection ${schema.name}`);
  }

  const snap = await db.collection(source).get();
  const docs = snap.docs.filter((d) => eligible(d.data())).map((d) => toDoc(d.id, d.data()));
  for (let i = 0; i < docs.length; i += 500) {
    const results = await client.collections(schema.name).documents().import(docs.slice(i, i + 500), { action: "upsert" });
    const failed = results.filter((r) => !r.success);
    if (failed.length) console.warn(`${schema.name}: ${failed.length} documents failed`, failed.slice(0, 3));
  }
  console.log(`${schema.name}: indexed ${docs.length} of ${snap.size} documents`);
}

if (process.argv.includes("--create-search-key")) {
  const key = await client.keys().create({
    description: "SUper web app (search only)",
    actions: ["documents:search"],
    collections: COLLECTIONS.map((c) => c.schema.name),
  });
  console.log(`Search-only key (set NEXT_PUBLIC_TYPESENSE_SEARCH_ONLY_API_KEY): ${key.value}`);
}
