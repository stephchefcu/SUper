// Global search over approved projects, approved and not-cancelled events, and active students.
// Matches any word of a name or title by its start, ignoring case and accents ("club" finds
// "Robotics Club"; people by full name or username). Never throws.
import { collection, getDocs, limit, query, where, type DocumentData, type QueryDocumentSnapshot } from "firebase/firestore";
import { db } from "./firebase";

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

// The words of a query, built like the server's searchTermsFor (functions/src/index.ts); keep in sync.
export function searchWords(text: string): string[] {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.slice(0, 15));
}

export async function searchAll(q: string): Promise<SearchResult[]> {
  const words = searchWords(q);
  if (!words.length) return [];
  return firestoreSearch(q.trim(), words).catch(() => []);
}

type Doc = QueryDocumentSnapshot<DocumentData>;

async function firestoreSearch(text: string, words: string[]): Promise<SearchResult[]> {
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
      getDocs(query(col, ...scope, where("searchTerms", "array-contains", key), limit(FETCH))).catch(() => null),
      getDocs(query(col, ...scope, ...prefix(field, legacyPrefix), limit(PER_TYPE))).catch(() => null),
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
    ...projects.slice(0, PER_TYPE).map((d) => ({ id: d.id, type: "project" as const, title: d.data().name, subtitle: d.data().category,
      image: d.data().logoUrl || null, category: d.data().category })),
    ...events.filter((d) => d.data().status !== "Cancelled").slice(0, PER_TYPE)
      .map((d) => ({ id: d.id, type: "event" as const, title: d.data().title, subtitle: d.data().locationType === "Virtual" ? "Online" : d.data().location,
        image: d.data().coverImageUrl || null, category: d.data().category, startMs: d.data().startDateTime?.toMillis?.() })),
    // Students who turned off "Appear in search" (Privacy settings) are left out.
    ...users.filter((d) => !d.data().isSuspended && !d.data().isPendingDeletion && !d.data().isDeleted && d.data().isDiscoverable !== false).slice(0, PER_TYPE)
      .map((d) => ({ id: d.id, type: "user" as const, title: d.data().fullName || d.data().username, subtitle: `@${d.data().username}`,
        image: d.data().avatarUrl || null })),
  ];
}
