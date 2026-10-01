// Global search: a Firestore prefix search over approved projects, approved and not-cancelled events,
// and active students (names and titles starting with the query, usernames too). Never throws.
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { db } from "./firebase";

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
  return firestoreSearch(text).catch(() => []);
}

async function firestoreSearch(text: string): Promise<SearchResult[]> {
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
