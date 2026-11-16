// Global search over approved projects, approved and not-cancelled events, and active students.
// Matches any word of a name or title by its start, ignoring case and accents ("club" finds
// "Robotics Club"; people by full name or username). Never throws.
import { collection, getDocs, limit, query, where, type DocumentData, type QueryDocumentSnapshot } from "firebase/firestore";
import { db } from "./firebase";
import { spellings } from "./translit";

export interface SearchResult {
  id: string;
  type: "project" | "event" | "user";
  title: string;
  subtitle?: string;
  /** Logo, cover or avatar, when there is one. */
  image?: string | null;
  /** Projects and events: their category (picks the color of the art without a picture). */
  category?: string;
  /** Events: when they start. */
  startMs?: number;
}

const PER_TYPE = 5;
const FETCH = 20; // more than shown: the other typed words are checked here, not in the query

// The words of a query, built like the server's searchTermsFor (functions/src/search.ts); keep in sync.
export function searchWords(text: string): string[] {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.slice(0, 15));
}

/** Results for what was typed and its Latin/Cyrillic spelling, up to `perType` of each kind. */
export async function searchAll(q: string, perType = PER_TYPE): Promise<SearchResult[]> {
  const variants = spellings(q.trim()).filter((v) => searchWords(v).length);
  const lists = await Promise.all(variants.map((v) => firestoreSearch(v, searchWords(v), perType).catch(() => [] as SearchResult[])));
  const seen = new Set<string>();
  const merged = lists.flat().filter((r) => !seen.has(r.type + r.id) && seen.add(r.type + r.id));
  // Keep the kinds together (clubs, events, people), each capped.
  return (["project", "event", "user"] as const).flatMap((type) => merged.filter((r) => r.type === type).slice(0, perType));
}

type Doc = QueryDocumentSnapshot<DocumentData>;

async function firestoreSearch(text: string, words: string[], perType: number): Promise<SearchResult[]> {
  const fetchN = Math.max(FETCH, perType * 2);
  // The longest word narrows the query most; every word must start one of the doc's words.
  const key = words.reduce((a, b) => (b.length > a.length ? b : a));
  const matches = (d: Doc) => {
    const terms: unknown = d.data().searchTerms;
    return Array.isArray(terms) && words.every((w) => terms.includes(w));
  };
  // Docs from before searchTerms existed (until scripts/backfill-search-terms.mjs has run) are
  // still found by the old case-sensitive prefix match.
  const titleCase = text.charAt(0).toUpperCase() + text.slice(1);
  const prefix = (field: string, value: string) => [where(field, ">=", value), where(field, "<=", value + "")];

  const search = async (name: string, field: string, legacyPrefix: string, approvedOnly: boolean) => {
    const col = collection(db, name);
    const scope = approvedOnly ? [where("approvalStatus", "==", "Approved")] : [];
    const [byTerm, legacy] = await Promise.all([
      getDocs(query(col, ...scope, where("searchTerms", "array-contains", key), limit(fetchN))).catch(() => null),
      getDocs(query(col, ...scope, ...prefix(field, legacyPrefix), limit(perType))).catch(() => null),
    ]);
    const seen = new Set<string>();
    const docs = [...(byTerm?.docs.filter(matches) || []), ...(legacy?.docs || [])].filter((d) => !seen.has(d.id) && seen.add(d.id));
    // Names that start with what was typed come first.
    const starts = (d: Doc) => String(d.data()[field] || "").toLowerCase().startsWith(text.toLowerCase());
    return docs.sort((a, b) => Number(starts(b)) - Number(starts(a)));
  };

  const [projects, events, users] = await Promise.all([
    search("projects", "name", titleCase, true),
    search("events", "title", titleCase, true),
    search("users", "username", text.toLowerCase().replace(/^@/, ""), false),
  ]);
  return [
    ...projects.slice(0, perType).map((d) => ({ id: d.id, type: "project" as const, title: d.data().name, subtitle: d.data().category,
      image: d.data().logoUrl || null, category: d.data().category })),
    ...events.filter((d) => d.data().status !== "Cancelled").slice(0, perType)
      .map((d) => ({ id: d.id, type: "event" as const, title: d.data().title, subtitle: d.data().locationType === "Virtual" ? "Online" : d.data().location,
        image: d.data().coverImageUrl || null, category: d.data().category, startMs: d.data().startDateTime?.toMillis?.() })),
    // Students who turned off "Appear in search" (Privacy settings) are left out.
    ...users.filter((d) => !d.data().isSuspended && !d.data().isPendingDeletion && !d.data().isDeleted && d.data().isDiscoverable !== false).slice(0, perType)
      .map((d) => ({ id: d.id, type: "user" as const, title: d.data().fullName || d.data().username, subtitle: `@${d.data().username}`,
        image: d.data().avatarUrl || null })),
  ];
}
