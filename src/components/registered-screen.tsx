"use client";

// After registering (design: "Registered" screen): what happens next, and a couple of other events
// this week. Shown in the "You're in!" dialog on the event page, under the ticket and calendar.
import { useEffect, useState } from "react";
import Link from "next/link";
import { collection, doc, getDoc, getDocs, limit, orderBy, query, Timestamp, where } from "firebase/firestore";
import { Award, Bell, ChevronRight, QrCode, Video } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { DateBlock, eventStart, eventPlace, formatTime } from "@/components/event-card";
import { t } from "@/i18n/translate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEvent = { id: string; [key: string]: any };

const DAY = 24 * 3600_000;

/** Reminders, then the door (or the meeting link), then the activity record. */
export function NextSteps({ online }: { online: boolean }) {
  const steps = [
    { icon: Bell, text: t("eventMore.nextReminders") },
    { icon: online ? Video : QrCode, text: online ? t("eventMore.nextOnline") : t("eventMore.nextDoor") },
    { icon: Award, text: t("eventMore.nextRecord") },
  ];
  return (
    <section className="rounded-2xl bg-secondary p-4 text-left">
      <h3 className="mb-2.5 font-brand text-lg leading-tight font-semibold text-heading">{t("eventMore.nextTitle")}</h3>
      <ol className="space-y-2.5">
        {steps.map(({ icon: Icon, text }, i) => (
          <li key={i} className="flex items-start gap-3 text-sm">
            <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-card text-primary">
              <Icon className="size-3.5" />
            </span>
            <span className="text-foreground/85">{text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Up to two other upcoming events in the next seven days: not this one, not cancelled, and not one
 * the student already has a ticket, waitlist spot or request for (their own attendee record). */
export function AlsoThisWeek({ eventId }: { eventId: string }) {
  const { user } = useAuth();
  const [items, setItems] = useState<AnyEvent[]>([]);
  useEffect(() => {
    if (!user) return;
    const now = Date.now();
    (async () => {
      const snap = await getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"),
        where("startDateTime", ">=", Timestamp.fromMillis(now)), where("startDateTime", "<=", Timestamp.fromMillis(now + 7 * DAY)),
        orderBy("startDateTime", "asc"), limit(6)));
      const candidates = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as AnyEvent)
        .filter((e) => e.id !== eventId && e.status !== "Cancelled");
      const mine = await Promise.all(candidates.map((e) =>
        getDoc(doc(db, "events", e.id, "attendees", user.uid)).then((a) => a.exists()).catch(() => false)));
      setItems(candidates.filter((_, i) => !mine[i]).slice(0, 2));
    })().catch(() => setItems([]));
  }, [eventId, user]);
  if (!items.length) return null;
  return (
    <section className="text-left">
      <h3 className="mb-2 font-brand text-lg leading-tight font-semibold text-heading">{t("eventMore.alsoThisWeek")}</h3>
      <ul className="divide-y divide-border">
        {items.map((e) => {
          const start = eventStart(e);
          return (
            <li key={e.id}>
              <Link href={`/events/${e.id}`} className="group flex items-center gap-3 py-2.5">
                <DateBlock date={start} />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate font-semibold transition-colors group-hover:text-primary">{e.title}</span>
                  <span className="mt-0.5 block truncate text-sm text-muted-foreground">
                    {start ? formatTime(start) : ""}{start ? " · " : ""}{eventPlace(e)}
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
