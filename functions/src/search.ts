// Search: searchTerms kept on clubs, events and people, so the app's search can match by prefix.
import { fn, reported } from './core';

// ---- Search: searchTerms on projects, events and users ----
// Firestore has no case-insensitive or mid-title search, so each searchable doc carries every word of
// its name (lowercased, accents stripped) and every prefix of each word. Global search queries
// array-contains on the first word typed and checks the rest on the client. The client builds its
// words the same way (searchWords in src/lib/search.ts); keep the two in sync.
const SEARCH_PREFIX_MAX = 15;
export function searchTermsFor(...texts: unknown[]): string[] {
  const terms = new Set<string>();
  for (const text of texts) {
    if (typeof text !== 'string') continue;
    const words = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    for (const word of words) {
      for (let n = 1; n <= Math.min(word.length, SEARCH_PREFIX_MAX); n++) terms.add(word.slice(0, n));
    }
  }
  return [...terms].slice(0, 300);
}

function indexSearchTerms(name: string, path: string, fields: string[]) {
  return fn.firestore.document(path).onWrite(reported(name, async (change) => {
    if (!change.after.exists) return null;
    const data = change.after.data()!;
    const terms = searchTermsFor(...fields.map((f) => data[f]));
    const current: unknown = data.searchTerms;
    // Our own write fires this again; equal terms end it (and skip every unrelated update).
    if (Array.isArray(current) && current.length === terms.length && current.every((t, i) => t === terms[i])) return null;
    try {
      await change.after.ref.update({ searchTerms: terms });
    } catch (e) {
      // Deleted since this write (triggers can run late): nothing left to index.
      if ((e as { code?: number }).code === 5) return null;
      throw e;
    }
    return null;
  }));
}

export const indexProjectSearch = indexSearchTerms('indexProjectSearch', 'projects/{projectId}', ['name']);
export const indexEventSearch = indexSearchTerms('indexEventSearch', 'events/{eventId}', ['title']);
export const indexUserSearch = indexSearchTerms('indexUserSearch', 'users/{userId}', ['fullName', 'username']);
