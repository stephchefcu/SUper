"use client";

import { use, useEffect, useState } from "react";
import { Download, Star } from "lucide-react";
import { toast } from "sonner";
import { BackLink, PageHeader, PageMessage } from "@/components/page-header";
import { InsightsSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { BarList, Columns, InsightCard, SplitBar, StatTile } from "@/components/insights-charts";
import { downloadCheckInCsv, getEventInsights, percent, reportEventRating, type EventInsights } from "@/lib/insights";
import { confirmAction } from "@/components/app-dialogs";
import { errorText } from "@/lib/errors";

const DAY = 24 * 60 * 60 * 1000;
const day = (ms: number) => new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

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
  return days === 1 ? "1 day" : `${days} days`;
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
      title: "Report this comment?",
      description: "It's hidden from you right away and an admin reviews it. Admins can see who wrote it.",
      confirmLabel: "Report",
      destructive: true,
    });
    if (!ok) return;
    try {
      await reportEventRating(eventId, id);
      setComments((c) => c.filter((x) => x.id !== id));
      toast.success("Reported. An admin will review it.");
    } catch (e) {
      toast.error(errorText(e, "Couldn't report the comment. Try again."));
    }
  };

  if (ratings.average === undefined || !ratings.distribution) {
    return (
      <InsightCard title="Ratings" description="From people who were checked in, without names.">
        <p className="text-sm text-muted-foreground">
          {ended ? `${ratings.count} of ${ratings.minimum} ratings so far. ` : "Attendees can rate the event for 7 days after it ends. "}
          Scores appear once {ratings.minimum} people have rated, so nobody can be identified.
        </p>
      </InsightCard>
    );
  }
  const dist = ratings.distribution;
  return (
    <InsightCard title="Ratings" description={`${ratings.count} ratings from people who were checked in, without names.`}>
      <div className="flex items-center gap-5">
        <div className="text-center">
          <p className="font-brand text-4xl font-bold tracking-tight text-primary">{ratings.average.toFixed(1)}</p>
          <div className="mt-1 flex justify-center" aria-label={`${ratings.average.toFixed(1)} out of 5`}>
            {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={`size-4 ${n <= Math.round(ratings.average!) ? "fill-primary text-primary" : "text-muted-foreground/40"}`} />)}
          </div>
        </div>
        <div className="flex-1">
          <BarList items={[5, 4, 3, 2, 1].map((n) => ({ label: `${n} star${n === 1 ? "" : "s"}`, count: dist[n - 1] }))} empty="" />
        </div>
      </div>
      {comments.length > 0 && (
        <ul className="mt-5 space-y-3 border-t border-border pt-4">
          {comments.map((c) => (
            <li key={c.id} className="text-sm">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">{c.score}/5</span>
                <span>{new Date(c.day).toLocaleDateString([], { dateStyle: "medium" })}</span>
                <button type="button" onClick={() => report(c.id)} className="ml-auto hover:text-destructive">Report</button>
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
  const params = use(props.params);
  const [data, setData] = useState<EventInsights | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    getEventInsights(params.id).then(setData).catch((e) => setError(errorText(e, "Couldn't load the insights. Try again in a minute.")));
  }, [params.id]);

  if (error) return <PageMessage>{error}</PageMessage>;
  if (!data) return <InsightsSkeleton />;

  const { event } = data;
  const started = event.startMs <= Date.now();
  const cancelled = event.status === "Cancelled";
  const regBins = registrationBins(data);
  const arrBins = arrivalBins(data);
  const peak = peakWindow(arrBins);
  const firstTimers = data.audienceSize - data.returning;
  const who = data.audienceBasis === "checkedIn" ? "Who came" : "Who's coming";

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <BackLink href={`/events/${event.id}`} label={event.title || "Event"} />
      <PageHeader
        title="Insights"
        description={`${event.title} · ${new Date(event.startMs).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`}
        actions={data.checkedInList.length > 0 && (
          <Button variant="outline" onClick={() => downloadCheckInCsv(event.title, data.checkedInList)}>
            <Download data-icon="inline-start" /> Attendee list (CSV)
          </Button>
        )}
      />

      {cancelled && <p className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">This event was cancelled.</p>}
      {!started && !cancelled && (
        <p className="rounded-xl bg-secondary px-4 py-3 text-sm text-muted-foreground">Turnout and arrival times appear once you start checking guests in.</p>
      )}
      {started && !cancelled && data.checkedIn === 0 && (
        <p className="rounded-xl bg-secondary px-4 py-3 text-sm text-muted-foreground">Nobody was checked in at this event, so turnout can&apos;t be measured. Scan tickets at the door next time.</p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Registered" value={data.registered} hint={event.capacity ? `${percent(data.registered, event.capacity)}% of ${event.capacity} seats` : "No seat limit"} />
        <StatTile label="Checked in" value={data.checkedIn} hint={data.checkedIn ? `${percent(data.checkedIn, data.registered)}% turnout` : started ? "No check-ins" : "Not started yet"} />
        <StatTile label="Waitlist" value={data.waitlisted} hint={data.promoted ? `${data.promoted} got a seat from it` : "Nobody promoted yet"} />
        <StatTile label="Cancellations" value={data.cancelled} hint="Registrations given back" />
      </div>

      <div className="grid gap-x-10 gap-y-10 lg:grid-cols-2">
        <InsightCard
          title="Registrations over time"
          description={data.filledAtMs
            ? `Full ${daysLabel(data.filledAtMs - (event.publishedMs ?? data.joins[0]))} after publishing.`
            : "From publishing to the start."}
        >
          <Columns bins={regBins} empty="No registrations yet." ariaLabel="Registrations per day" />
        </InsightCard>

        <InsightCard title="Arrivals" description={peak ? `Most people arrived around ${peak}.` : "When people were checked in."}>
          <Columns bins={arrBins} empty="Arrival times appear after check-in." ariaLabel="Check-ins per 15 minutes" />
        </InsightCard>

        <InsightCard title={who} description={`${data.audienceSize} ${data.audienceBasis === "checkedIn" ? "checked in" : "registered"}. Groups smaller than 3 aren't shown.`}>
          <div className="space-y-5">
            {data.audienceSize > 0 && (
              <SplitBar a={{ label: "First time at your events", count: firstTimers }} b={{ label: "Returning", count: data.returning }} />
            )}
            <div>
              <p className="mb-2 text-sm font-semibold">Intended majors</p>
              <BarList items={data.majors} empty="Not enough people share a major yet." />
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold">Top skills</p>
              {data.skills.length ? (
                <div className="flex flex-wrap gap-2">
                  {data.skills.map((s) => (
                    <span key={s.label} className="rounded-full bg-secondary px-3 py-1 text-sm">{s.label} <span className="font-semibold">{s.count}</span></span>
                  ))}
                </div>
              ) : <p className="text-sm text-muted-foreground">Not enough people share a skill yet.</p>}
            </div>
          </div>
        </InsightCard>

        <RatingsCard eventId={event.id} ratings={data.ratings} ended={event.endMs <= Date.now()} />

        <InsightCard title="After the event" description="Within a week of the start.">
          <div className="grid grid-cols-2 gap-3">
            <StatTile label="SUgram photos posted" value={data.moments} hint="From check-in" />
            <StatTile label="New followers" value={data.newFollowers} hint={event.organizerName || "Your project"} />
          </div>
        </InsightCard>
      </div>
    </div>
  );
}
