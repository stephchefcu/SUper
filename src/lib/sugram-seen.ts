// "New replies" dots in SUgram: how many replies each thread had when this browser last opened it.
// A per-viewer convenience, kept in localStorage (it may be missing or blocked: then no dots).
const KEY = "sugram_seen";
const MAX = 300; // most recently opened threads kept

type Seen = Record<string, { n: number; at: number }>;

function read(): Seen {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/** Replies the thread had when last opened here, or null if never opened. */
export function seenReplies(threadId: string): number | null {
  const entry = read()[threadId];
  return entry ? entry.n : null;
}

export function markSeen(threadId: string, replies: number) {
  try {
    const seen = read();
    seen[threadId] = { n: replies, at: Date.now() };
    const ids = Object.keys(seen);
    if (ids.length > MAX) ids.sort((a, b) => seen[a].at - seen[b].at).slice(0, ids.length - MAX).forEach((id) => delete seen[id]);
    localStorage.setItem(KEY, JSON.stringify(seen));
  } catch {
    // not saved: the dot just shows again next time
  }
}
