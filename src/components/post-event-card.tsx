"use client";

// An event attached to a post ("we're running this on Friday"): a small card with the date and a
// link to register. Loaded live, so it shows the event as it is now (or nothing if it was cancelled).
import { useEffect, useState } from "react";
import Link from "next/link";
import { doc, getDoc } from "firebase/firestore";
import { ChevronRight } from "lucide-react";
import { db } from "@/lib/firebase";
import { DateBlock, eventPlace, eventStart, formatTime } from "@/components/event-card";
import { t } from "@/i18n/translate";
import { useNow } from "@/lib/use-now";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEvent = { id: string; [key: string]: any };

export function PostEventCard({ eventId }: { eventId: string }) {
  const now = useNow();
  const [event, setEvent] = useState<AnyEvent | null>(null);
  useEffect(() => {
    getDoc(doc(db, "events", eventId))
      .then((snap) => setEvent(snap.exists() ? { id: snap.id, ...snap.data() } : null))
      .catch(() => setEvent(null));
  }, [eventId]);
  if (!event || event.status === "Cancelled" || event.approvalStatus !== "Approved") return null;
  const start = eventStart(event);
  const ended = (event.endDateTime?.toMillis?.() ?? 0) < now;
  return (
    <Link href={`/events/${event.id}`} className="flex max-w-md items-center gap-3 rounded-2xl border border-border bg-card p-3 transition-colors hover:bg-muted">
      <DateBlock date={start} highlight />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate font-semibold">{event.title}</span>
        <span className="block truncate text-xs text-muted-foreground">{start ? formatTime(start) : ""} · {eventPlace(event)}</span>
      </span>
      <span className="flex shrink-0 items-center gap-0.5 text-sm font-semibold text-primary">
        {ended ? t("postEvent.see") : t("postEvent.register")} <ChevronRight className="size-4" />
      </span>
    </Link>
  );
}
