// Architecture: Search Engine. Typesense first (one multi-search over projects, events and users);
// if it is down or times out, a simple Firestore prefix search that only returns what search itself
// would (approved projects, approved and not-cancelled events, active students). Never throws.
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { db } from "./firebase";
import { typesense } from "./typesense";

export interface SearchResult {
  id: string;
  type: "project" | "event" | "user";
  title: string;
  subtitle?: string;
}

const PER_TYPE = 5;

export async function searchAll(q: string): Promise<SearchResult[]> {
  const text = q.trim();
  if (!text) return [];
  try {
    const { results } = await typesense.multiSearch.perform({
      searches: [
        { collection: "projects", q: text, query_by: "name,category,description", per_page: PER_TYPE },
        { collection: "events", q: text, query_by: "title,location,tags", per_page: PER_TYPE },
        { collection: "users", q: text, query_by: "username,fullName", per_page: PER_TYPE },
      ],
    }, {});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const hits = (i: number) => ((results[i] as any)?.hits || []).map((h: any) => h.document);
    return [
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ...hits(0).map((d: any) => ({ id: d.id, type: "project" as const, title: d.name, subtitle: d.category })),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ...hits(1).map((d: any) => ({ id: d.id, type: "event" as const, title: d.title, subtitle: d.location })),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ...hits(2).map((d: any) => ({ id: d.id, type: "user" as const, title: d.fullName || d.username, subtitle: `@${d.username}` })),
    ];
  } catch (e) {
    console.warn("Typesense search failed, falling back to Firestore", e);
    return firestoreFallback(text).catch(() => []);
  }
}

// Project IDs matching the SU Projects search bar, or null when the search engine is unavailable
// (the page then filters its own list).
export async function searchProjectIds(q: string): Promise<Set<string> | null> {
  try {
    const res = await typesense.collections("projects").documents().search({
      q: q.trim(), query_by: "name,category,description", per_page: 100,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new Set((res.hits || []).map((h: any) => h.document.id));
  } catch {
    return null;
  }
}

async function firestoreFallback(text: string): Promise<SearchResult[]> {
  // Prefix search: names and titles are usually capitalized, usernames are lowercase.
  const titleCase = text.charAt(0).toUpperCase() + text.slice(1);
  const lower = text.toLowerCase();
  const prefix = (field: string, value: string) => [where(field, ">=", value), where(field, "<=", value + "")];

  const [projects, events, users] = await Promise.all([
    getDocs(query(collection(db, "projects"), where("approvalStatus", "==", "Approved"), ...prefix("name", titleCase), limit(PER_TYPE))),
    getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"), ...prefix("title", titleCase), limit(PER_TYPE))),
    getDocs(query(collection(db, "users"), ...prefix("username", lower), limit(PER_TYPE * 2))),
  ]);
  return [
    ...projects.docs.map(d => ({ id: d.id, type: "project" as const, title: d.data().name, subtitle: d.data().category })),
    ...events.docs.filter(d => d.data().status !== "Cancelled")
      .map(d => ({ id: d.id, type: "event" as const, title: d.data().title, subtitle: d.data().location })),
    ...users.docs.filter(d => !d.data().isSuspended && !d.data().isPendingDeletion && !d.data().isDeleted)
      .slice(0, PER_TYPE)
      .map(d => ({ id: d.id, type: "user" as const, title: d.data().fullName || d.data().username, subtitle: `@${d.data().username}` })),
  ];
}
