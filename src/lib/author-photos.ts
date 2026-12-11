"use client";

// The photo on a post, comment or reply. createPost and createComment copy the author's photo into
// the post (authorAvatar) when it's written, so a photo added or changed afterwards (most students add
// one after their first post), or a club's new logo, never reached the older posts: they kept showing
// initials. The live photo is looked up from the public profile or the club, batched (30 profiles per
// query) and kept for the session, so a feed page costs one read per author, once.

import { useEffect, useSyncExternalStore } from "react";
import { collection, doc, documentId, getDoc, getDocs, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { profilePhoto } from "@/lib/images";

export { profilePhoto };
export type PhotoOwner = "user" | "project";

const found = new Map<string, string | null>(); // "user/uid" or "project/id" -> photo (null: none)
const asked = new Set<string>();
const waitingUsers = new Set<string>();
let flushQueued = false;
let version = 0;
const listeners = new Set<() => void>();

function publish() {
  version++;
  listeners.forEach((l) => l());
}

async function flush() {
  flushQueued = false;
  const ids = [...waitingUsers];
  waitingUsers.clear();
  for (let i = 0; i < ids.length; i += 30) {
    const batch = ids.slice(i, i + 30);
    try {
      const snap = await getDocs(query(collection(db, "users"), where(documentId(), "in", batch)));
      const byId = new Map(snap.docs.map((d) => [d.id, d.data()]));
      // A profile that's gone (deleted account) has no photo.
      for (const id of batch) found.set(`user/${id}`, profilePhoto(byId.get(id)));
    } catch {
      batch.forEach((id) => asked.delete(`user/${id}`)); // keep the copied photo; try again next time
    }
  }
  publish();
}

function request(owner: PhotoOwner, id: string) {
  const key = `${owner}/${id}`;
  if (asked.has(key)) return;
  asked.add(key);
  if (owner === "project") {
    // Clubs are few: one read each (a club the reader can't open keeps the copied logo).
    getDoc(doc(db, "projects", id))
      .then((snap) => { found.set(key, snap.exists() ? (snap.data().logoUrl as string) || null : null); publish(); })
      .catch(() => asked.delete(key));
    return;
  }
  waitingUsers.add(id);
  if (!flushQueued) {
    flushQueued = true;
    // Everything asked for during one render (a page of posts) goes out together.
    setTimeout(flush, 0);
  }
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const getVersion = () => version;

/**
 * The live photo of a post or comment author: their profile photo, or the club's logo for a club's
 * post. Until it's known (or if it can't be read) the photo copied into the post is shown.
 */
export function useAuthorPhoto(owner: PhotoOwner, id: string | null | undefined, copied?: string | null): string | null {
  useSyncExternalStore(subscribe, getVersion, getVersion);
  useEffect(() => { if (id) request(owner, id); }, [owner, id]);
  const key = `${owner}/${id}`;
  return id && found.has(key) ? found.get(key) ?? null : copied || null;
}
