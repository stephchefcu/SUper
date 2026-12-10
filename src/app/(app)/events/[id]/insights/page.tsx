"use client";

import { use, useEffect, useState } from "react";
import { Download, Star } from "lucide-react";
import { toast } from "sonner";
import { BackLink, PageHeader, PageMessage } from "@/components/page-header";
import { EventRail } from "@/components/event-rail";
import { InsightsSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { BarList, Columns, InsightCard, SplitBar, StatTile } from "@/components/insights-charts";
import { downloadCheckInCsv, getEventInsights, percent, reportEventRating, type EventInsights } from "@/lib/insights";
import { confirmAction } from "@/components/app-dialogs";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";
import { useNow } from "@/lib/use-now";

const DAY = 24 * 60 * 60 * 1000;
const day = (ms: number) => formatDate(new Date(ms), { month: "short", day: "numeric" });
const time = (ms: number) => formatDate(new Date(ms), { hour: "numeric", minute: "2-digit" });

// Registrations per day from publishing to the start (per week when that's longer than three weeks).
function registrationBins(d: EventInsights) {
  if (d.joins.length === 0) return [];
  const from = Math.min(d.event.publishedMs ?? d.joins[0], d.joins[0]);
  const to = Math.min(d.event.startMs, Date.now());
  const step = to - from > 21 * DAY ? 7 * DAY : DAY;
  const count = Math.max(1, Math.ceil((to - from) / step));
  const bins = Array.from({ length: count }, (_, i) => ({ label: day(from + i * step), count: 0 }));
  for (const j of d.joins) bins[Math.min(count - 1, Math.max(0, Math.floor((j - from) / step)))].count += 1;
  return bins;
}

// Check-ins in 15-minute steps from an hour before the start (early and late arrivals in the end bins).
function arrivalBins(d: EventInsights) {
  if (d.checkIns.length === 0) return [];
  const step = 15 * 60 * 1000;
  const from = Math.floor((d.event.startMs - 60 * 60 * 1000) / step) * step; // on the quarter hour
  const hour = 60 * 60 * 1000;
  const last = d.checkIns[d.checkIns.length - 1];
  // Up to the end (at most 3 hours in), or the last arrival if later (at most 6 hours in).
  const to = Math.max(d.event.startMs + step, Math.min(d.event.endMs, d.event.startMs + 3 * hour), Math.min(last + step, d.event.startMs + 6 * hour));
  const count = Math.max(1, Math.ceil((to - from) / step));
  const bins = Array.from({ length: count }, (_, i) => ({ label: time(from + i * step), count: 0 }));
  for (const c of d.checkIns) bins[Math.min(count - 1, Math.max(0, Math.floor((c - from) / step)))].count += 1;
  return bins;
}

function daysLabel(ms: number) {
  const days = Math.max(1, Math.round(ms / DAY));
  return t("eventInsights.days", { count: days });
}

function peakWindow(bins: { label: string; count: number }[]) {
  if (bins.length === 0) return null;
  const i = bins.reduce((best, b, j) => (b.count > bins[best].count ? j : best), 0);
  return bins[i].label;
}

function RatingsCard({ eventId, ratings, ended }: { eventId: string; ratings: EventInsights["ratings"]; ended: boolean }) {
  const [comments, setComments] = useState(ratings.comments || []);
  const report = async (id: string) => {
    const ok = await confirmAction({
      title: t("eventInsights.reportTitle"),
      description: t("eventInsights.reportBody"),
      confirmLabel: t("eventInsights.report"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await reportEventRating(eventId, id);
      setComments((c) => c.filter((x) => x.id !== id));
      toast.success(t("eventInsights.reported"));
    } catch (e) {
      toast.error(errorText(e, t("eventInsights.reportFailed")));
    }
  };

  if (ratings.average === undefined || !ratings.distribution) {
    return (
      <InsightCard title={t("eventInsights.ratings")} description={t("eventInsights.ratingsHint")}>
        <p className="text-sm text-muted-foreground">
          {ended ? t("eventInsights.ratingsSoFar", { count: ratings.count, minimum: ratings.minimum }) : t("eventInsights.ratingsWindow")}{" "}
          {t("eventInsights.ratingsMinimum", { minimum: ratings.minimum })}
        </p>
      </InsightCard>
    );
  }
  const dist = ratings.distribution;
  return (
    <InsightCard title={t("eventInsights.ratings")} description={t("eventInsights.ratingsCount", { count: ratings.count })}>
      <div className="flex items-center gap-5">
        <div className="text-center">
          <p className="font-brand text-4xl font-bold tracking-tight text-primary">{ratings.average.toFixed(1)}</p>
          <div className="mt-1 flex justify-center" aria-label={t("eventInsights.outOf5", { score: ratings.average.toFixed(1) })}>
            {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={`size-4 ${n <= Math.round(ratings.average!) ? "fill-primary text-primary" : "text-muted-foreground/40"}`} />)}
          </div>
        </div>
        <div className="flex-1">
          <BarList items={[5, 4, 3, 2, 1].map((n) => ({ label: t("eventInsights.stars", { count: n }), count: dist[n - 1] }))} empty="" />
        </div>
      </div>
      {comments.length > 0 && (
        <ul className="mt-5 space-y-3 border-t border-border pt-4">
          {comments.map((c) => (
            <li key={c.id} className="text-sm">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">{c.score}/5</span>
                <span>{formatDate(new Date(c.day), { dateStyle: "medium" })}</span>
                <button type="button" onClick={() => report(c.id)} className="ml-auto hover:text-destructive">{t("eventInsights.report")}</button>
              </div>
              <p className="mt-1 whitespace-pre-wrap">{c.comment}</p>
            </li>
          ))}
        </ul>
      )}
    </InsightCard>
  );
}

export default function EventInsightsPage(props: { params: Promise<{ id: string }> }) {
  const now = useNow();
  const params = use(props.params);
  const [data, setData] = useState<EventInsights | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    getEventInsights(params.id).then(setData).catch((e) => setError(errorText(e, t("eventInsights.loadFailed"))));
  }, [params.id]);

  if (error) return <PageMessage>{error}</PageMessage>;
  // While loading, keep the space for the steps rail so the page doesn't shift when it appears
  if (!data) return <div className="xl:grid xl:grid-cols-[12rem_minmax(0,1fr)] xl:gap-10"><div className="hidden xl:block" /><InsightsSkeleton /></div>;

  const { event } = data;
  const started = event.startMs <= now;
  const cancelled = event.status === "Cancelled";
  const regBins = registrationBins(data);
  const arrBins = arrivalBins(data);
  const peak = peakWindow(arrBins);
  const firstTimers = data.audienceSize - data.returning;
  const who = data.audienceBasis === "checkedIn" ? t("eventInsights.whoCame") : t("eventInsights.whoComing");

  return (
    <div className="xl:grid xl:grid-cols-[12rem_minmax(0,1fr)] xl:gap-10">
      <aside className="hidden xl:block"><EventRail eventId={event.id} title={event.title} ended={event.endMs <= now} /></aside>
      <div className="min-w-0 max-w-5xl space-y-8">
      <BackLink href={`/events/${event.id}`} label={event.title || t("eventInsights.event")} />
      <PageHeader
        title={t("eventInsights.title")}
        description={`${event.title} · ${formatDate(new Date(event.startMs), { dateStyle: "medium", timeStyle: "short" })}`}
        actions={data.checkedInList.length > 0 && (
          <Button variant="outline" onClick={() => downloadCheckInCsv(event.title, data.checkedInList)}>
            <Download data-icon="inline-start" /> {t("eventInsights.csv")}
          </Button>
        )}
      />

      {cancelled && <p className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{t("eventInsights.cancelled")}</p>}
      {!started && !cancelled && (
        <p className="rounded-xl bg-secondary px-4 py-3 text-sm text-muted-foreground">{t("eventInsights.notStarted")}</p>
      )}
      {started && !cancelled && data.checkedIn === 0 && (
        <p className="rounded-xl bg-secondary px-4 py-3 text-sm text-muted-foreground">{t("eventInsights.noCheckIns")}</p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t("eventInsights.registered")} value={data.registered} hint={event.capacity ? t("eventInsights.ofSeats", { percent: percent(data.registered, event.capacity), capacity: event.capacity }) : t("eventInsights.noLimit")} />
        <StatTile label={t("events.checkedIn")} value={data.checkedIn} hint={data.checkedIn ? t("eventInsights.turnout", { percent: percent(data.checkedIn, data.registered) }) : started ? t("insights.noCheckIns") : t("eventInsights.notStartedYet")} />
        <StatTile label={t("eventInsights.waitlist")} value={data.waitlisted} hint={data.promoted ? t("eventInsights.promoted", { count: data.promoted }) : t("eventInsights.nobodyPromoted")} />
        <StatTile label={t("eventInsights.cancellations")} value={data.cancelled} hint={t("eventInsights.cancellationsHint")} />
      </div>

      <div className="grid gap-x-10 gap-y-10 lg:grid-cols-2">
        <InsightCard
          title={t("eventInsights.registrations")}
          description={data.filledAtMs
            ? t("eventInsights.filledAfter", { days: daysLabel(data.filledAtMs - (event.publishedMs ?? data.joins[0])) })
            : t("eventInsights.registrationsHint")}
        >
          <Columns bins={regBins} empty={t("eventInsights.noRegistrations")} ariaLabel={t("eventInsights.registrationsAria")} />
        </InsightCard>

        <InsightCard title={t("eventInsights.arrivals")} description={peak ? t("eventInsights.peak", { time: peak }) : t("eventInsights.arrivalsHint")}>
          <Columns bins={arrBins} empty={t("eventInsights.noArrivals")} ariaLabel={t("eventInsights.arrivalsAria")} />
        </InsightCard>

        <InsightCard title={who} description={t(data.audienceBasis === "checkedIn" ? "eventInsights.audienceCheckedIn" : "eventInsights.audienceRegistered", { count: data.audienceSize })}>
          <div className="space-y-5">
            {data.audienceSize > 0 && (
              <SplitBar a={{ label: t("eventInsights.firstTime"), count: firstTimers }} b={{ label: t("eventInsights.returning"), count: data.returning }} />
            )}
            <div>
              <p className="mb-2 text-sm font-semibold">{t("eventInsights.majors")}</p>
              <BarList items={data.majors} empty={t("eventInsights.noMajors")} />
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold">{t("eventInsights.skills")}</p>
              {data.skills.length ? (
                <div className="flex flex-wrap gap-2">
                  {data.skills.map((s) => (
                    <span key={s.label} className="rounded-full bg-secondary px-3 py-1 text-sm">{s.label} <span className="font-semibold">{s.count}</span></span>
                  ))}
                </div>
              ) : <p className="text-sm text-muted-foreground">{t("eventInsights.noSkills")}</p>}
            </div>
          </div>
        </InsightCard>

        <RatingsCard eventId={event.id} ratings={data.ratings} ended={event.endMs <= now} />

        <InsightCard title={t("eventInsights.after")} description={t("eventInsights.afterHint")}>
          <div className="grid grid-cols-2 gap-3">
            <StatTile label={t("eventInsights.photos")} value={data.moments} hint={t("eventInsights.photosHint")} />
            <StatTile label={t("eventInsights.followers")} value={data.newFollowers} hint={event.organizerName || t("eventInsights.yourProject")} />
          </div>
        </InsightCard>
      </div>
    </div>
    </div>
  );
}
