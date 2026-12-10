"use client";

// "2 you know are going" with their faces, on event cards and rows. The cards on a page ask
// together: each one adds its event to a queue and one getEventsGoing call answers them all (up to
// 30 events a call). Answers are kept for five minutes while the app is open.
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { PersonAvatar } from "@/components/person-avatar";
import { getEventsGoing, type CardGoing as Going } from "@/lib/events";
import { t } from "@/i18n/translate";

const KEEP_MS = 5 * 60_000;
const BATCH = 30;
const answers = new Map<string, { at: number; going: Going | null }>(); // `${uid}/${eventId}`
const waiting = new Map<string, Array<(g: Going | null) => void>>(); // eventId -> listeners
let queuedFor = "";
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  timer = null;
  const uid = queuedFor;
  const ids = [...waiting.keys()];
  const listeners = new Map(waiting);
  waiting.clear();
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    getEventsGoing(chunk)
      .then((events) => chunk.forEach((id) => {
        const going = events[id] || null;
        answers.set(`${uid}/${id}`, { at: Date.now(), going });
        listeners.get(id)?.forEach((fn) => fn(going));
      }))
      .catch(() => chunk.forEach((id) => listeners.get(id)?.forEach((fn) => fn(null))));
  }
}

function lookup(uid: string, eventId: string, done: (g: Going | null) => void) {
  const kept = answers.get(`${uid}/${eventId}`);
  if (kept && Date.now() - kept.at < KEEP_MS) return done(kept.going);
  if (queuedFor !== uid) { waiting.clear(); queuedFor = uid; }
  waiting.set(eventId, [...(waiting.get(eventId) || []), done]);
  if (!timer) timer = setTimeout(flush, 60);
}

/** Nothing until the answer comes, and nothing when nobody you know is going (or they hide it).
 *  endsAt (ms): an event that has ended is not looked up. */
export function CardGoing({ eventId, endsAt, className = "" }: { eventId: string; endsAt?: number | null; className?: string }) {
  const { user } = useAuth();
  const [going, setGoing] = useState<Going | null>(null);
  useEffect(() => {
    if (!user || (endsAt != null && endsAt < Date.now())) return;
    let live = true;
    lookup(user.uid, eventId, (g) => { if (live) setGoing(g); });
    return () => { live = false; };
  }, [user, eventId, endsAt]);
  if (!going || going.count === 0) return null;
  return (
    <span className={`flex min-w-0 items-center gap-2 text-xs font-semibold text-heading ${className}`}>
      <span className="flex shrink-0 -space-x-1.5">
        {going.faces.map((f) => <PersonAvatar key={f.uid} name={f.name} src={f.avatarUrl} size={20} className="ring-2 ring-background" />)}
      </span>
      <span className="truncate">{t("eventExtras.cardGoing", { count: going.count })}</span>
    </span>
  );
}
