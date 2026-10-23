"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";

// Usage analytics (Admin > Usage): which kinds of page students open. Only the page type is sent
// ("/events/[id]", never an id, a name or anything typed), batched every 30 seconds to logUsage,
// which also marks the student active for the day. Nothing goes to any other service.
const FLUSH_MS = 30_000;
let queue: string[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

/** "/events/AbC123…/report" -> "/events/[id]/report"; "/@alex" -> "/@[user]". */
export function pageType(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean).map((part, i, all) => {
    if (part.startsWith("@")) return "@[user]";
    const parent = all[i - 1];
    // Ids: Firestore ids and anything long or mixed; profile and thread ids are always ids.
    if (parent === "profile" || parent === "thread" || parent === "u") return "[id]";
    if ((parent === "events" || parent === "projects") && !["create"].includes(part)) return "[id]";
    if (part.length >= 16 || /\d/.test(part) && /[a-zA-Z]/.test(part) && part.length >= 10) return "[id]";
    return part.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 30);
  });
  return `/${parts.join("/")}`.slice(0, 60);
}

async function flush() {
  timer = null;
  if (queue.length === 0) return;
  const pages = queue.slice(0, 40);
  queue = queue.slice(40);
  try {
    await httpsCallable<{ pages: string[] }, { ok: boolean }>(functions, "logUsage")({ pages });
  } catch {
    // Analytics never gets in the way: a failed batch is dropped.
  }
  if (queue.length) schedule();
}

function schedule() {
  if (!timer) timer = setTimeout(flush, FLUSH_MS);
}

/** Counts each page a signed-in student opens (once per visit to it). */
export function useUsageTracking(enabled: boolean) {
  const pathname = usePathname();
  useEffect(() => {
    if (!enabled || !pathname) return;
    const page = pageType(pathname);
    if (queue[queue.length - 1] !== page) queue.push(page);
    schedule();
  }, [enabled, pathname]);

  // Leaving or hiding the tab sends what's waiting.
  useEffect(() => {
    if (!enabled) return;
    const onHide = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [enabled]);
}
