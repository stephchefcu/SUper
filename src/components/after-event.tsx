"use client";

// "After the event", for the host club's officers once an event has ended: the report, photos,
// ratings and insights, expenses and whether it counted for the club's standing, in one place.
import { useEffect, useState } from "react";
import Link from "next/link";
import { collection, doc, getDoc, getDocs, limit, query } from "firebase/firestore";
import { Check, ChevronRight } from "lucide-react";
import { db } from "@/lib/firebase";
import { useSettings } from "@/lib/useSettings";
import { t } from "@/i18n/translate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEvent = { id: string; [key: string]: any };

export function AfterEventCard({ event }: { event: AnyEvent }) {
  const { settings } = useSettings();
  const [hasPhotos, setHasPhotos] = useState<boolean | null>(null);
  const [minCheckIns, setMinCheckIns] = useState(5);

  useEffect(() => {
    getDocs(query(collection(db, `events/${event.id}/photos`), limit(1))).then((s) => setHasPhotos(!s.empty)).catch(() => setHasPhotos(false));
    getDoc(doc(db, "settings", "global")).then((s) => {
      const n = s.data()?.clubStanding?.minCheckIns;
      if (Number.isInteger(n)) setMinCheckIns(n);
    }).catch(() => {});
  }, [event.id]);

  const checkedIn: number = event.checkedInCount || 0;
  const items = [
    { key: "report", done: !!event.report, href: `/events/${event.id}/report`, title: t("afterEvent.report"), hint: event.report ? t("afterEvent.reportDone") : t("afterEvent.reportHint") },
    { key: "photos", done: !!hasPhotos, href: "#album", title: t("afterEvent.photos"), hint: hasPhotos ? t("afterEvent.photosDone") : t("afterEvent.photosHint") },
    { key: "insights", done: false, href: `/events/${event.id}/insights`, title: t("afterEvent.insights"), hint: t("afterEvent.insightsHint", { n: checkedIn }) },
    ...(settings.features.budgets ? [{ key: "budget", done: false, href: `/clubs/${event.projectId}/manage?section=budget`, title: t("afterEvent.budget"), hint: t("afterEvent.budgetHint") }] : []),
    ...(settings.features.standing ? [{
      key: "standing", done: checkedIn >= minCheckIns, href: `/clubs/${event.projectId}/manage?section=standing`, title: t("afterEvent.standing"),
      hint: checkedIn >= minCheckIns ? t("afterEvent.standingCounts", { n: checkedIn }) : t("afterEvent.standingNot", { n: checkedIn, need: minCheckIns }),
    }] : []),
  ];

  return (
    <section aria-labelledby="after-event" className="rounded-2xl border border-primary/25 bg-primary/5 p-4 sm:p-5">
      <h2 id="after-event" className="font-semibold">{t("afterEvent.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("afterEvent.intro")}</p>
      <ul className="mt-3 grid gap-1 sm:grid-cols-2">
        {items.map((i) => (
          <li key={i.key}>
            <Link href={i.href} className="group flex items-center gap-3 rounded-xl p-2.5 transition-colors hover:bg-card">
              <span className={`flex size-7 shrink-0 items-center justify-center rounded-full border-2 ${i.done ? "border-success bg-success text-white" : "border-border bg-card"}`}>
                {i.done && <Check className="size-4" strokeWidth={3} />}
              </span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-sm font-semibold">{i.title}</span>
                <span className="block text-xs text-muted-foreground">{i.hint}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
