"use client";

import { use, useEffect, useState } from "react";
import { BackLink, PageHeader, PageMessage } from "@/components/page-header";
import { InsightsSkeleton } from "@/components/skeletons";
import { EventRow, InsightCard, StatTile } from "@/components/insights-charts";
import { getProjectInsights, percent, type ProjectInsights } from "@/lib/insights";
import { errorText } from "@/lib/errors";

export default function ProjectInsightsPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const [data, setData] = useState<ProjectInsights | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    getProjectInsights(params.id).then(setData).catch((e) => setError(errorText(e, "Couldn't load the insights. Try again in a minute.")));
  }, [params.id]);

  if (error) return <PageMessage>{error}</PageMessage>;
  if (!data) return <InsightsSkeleton />;

  const now = Date.now();
  const past = data.events.filter((e) => e.startMs <= now);
  const upcoming = data.events.filter((e) => e.startMs > now && e.status !== "Cancelled").reverse();

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <BackLink href={`/projects/${data.project.id}`} label={data.project.name || "Project"} />
      <PageHeader title="Insights" description={`How ${data.project.name}'s events are doing.`} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Events held" value={data.eventsHeld} hint={data.upcoming ? `${data.upcoming} coming up` : "None coming up"} />
        <StatTile label="People reached" value={data.uniqueAttendees} hint={`${data.totalCheckIns} check-ins in total`} />
        <StatTile label="Came back" value={data.repeatAttendees} hint={data.uniqueAttendees ? `${percent(data.repeatAttendees, data.uniqueAttendees)}% attended 2+ events` : "Attended 2+ events"} />
        <StatTile label="Average turnout" value={data.averageTurnout === null ? "-" : `${Math.round(data.averageTurnout * 100)}%`} hint={`${data.project.followers} followers`} />
      </div>

      {upcoming.length > 0 && (
        <InsightCard title="Coming up" description="Registrations so far.">
          <ul className="-mx-3">{upcoming.map((e) => <EventRow key={e.id} e={e} />)}</ul>
        </InsightCard>
      )}

      <InsightCard title="Past events" description="Turnout counts events where tickets were scanned at the door.">
        {past.length ? (
          <ul className="-mx-3">{past.map((e) => <EventRow key={e.id} e={e} />)}</ul>
        ) : (
          <p className="text-sm text-muted-foreground">No events held yet.</p>
        )}
      </InsightCard>
    </div>
  );
}
