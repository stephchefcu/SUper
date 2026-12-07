"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Segmented } from "@/components/segmented";
import { EventRow, InsightCard, StatTile } from "@/components/insights-charts";
import { getAdminInsights, percent, type AdminInsights } from "@/lib/insights";
import { errorText } from "@/lib/errors";

// Admin > Insights: platform-wide attendance, the busiest projects, and every event with a link to
// its own insights page (admins can open any event's or project's insights).
export function AdminInsightsView() {
  const [days, setDays] = useState<"30" | "90" | "365">("30");
  const [data, setData] = useState<AdminInsights | null>(null);
  const [error, setError] = useState("");

  const pickDays = (d: typeof days) => { setDays(d); setData(null); setError(""); };
  useEffect(() => {
    getAdminInsights(Number(days)).then(setData).catch((e) => setError(errorText(e, "Couldn't load the insights. Try again in a minute.")));
  }, [days]);

  return (
    <div className="space-y-6 p-5 md:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold tracking-tight">Insights</h2>
          <p className="text-sm text-muted-foreground">Attendance across every approved event.</p>
        </div>
        <Segmented value={days} onChange={pickDays} className="shrink-0" options={[{ value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "365", label: "1 year" }]} />
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {!data && !error && <p className="py-12 text-center text-muted-foreground">Loading insights…</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatTile label="Events held" value={data.eventsHeld} hint={`${data.cancelled} cancelled · ${data.upcoming} in the next 30 days`} />
            <StatTile label="Registrations" value={data.registrations} hint="At events held" />
            <StatTile label="Check-ins" value={data.checkIns} hint={data.registrations ? `${percent(data.checkIns, data.registrations)}% of registrations` : "No registrations yet"} />
            <StatTile
              label="Turnout"
              value={data.turnout === null ? "–" : `${Math.round(data.turnout * 100)}%`}
              hint={data.turnout === null ? "No check-ins yet"
                : data.eventsWithoutCheckIn ? `${data.eventsWithoutCheckIn} event${data.eventsWithoutCheckIn === 1 ? "" : "s"} without check-in left out` : "Events with check-in"}
            />
          </div>

          <InsightCard title="Most active projects" description="By check-ins at events held.">
            {data.topProjects.length ? (
              <ul className="-mx-3">
                {data.topProjects.map((p) => (
                  <li key={p.projectId}>
                    <Link href={`/clubs/${p.projectId}/insights`} className="flex items-center gap-4 rounded-xl px-3 py-3 transition-colors hover:bg-muted">
                      <span className="min-w-0 flex-1 truncate font-semibold">{p.name || "Project"}</span>
                      <span className="text-sm text-muted-foreground tabular-nums">{p.events} event{p.events === 1 ? "" : "s"}</span>
                      <span className="w-28 text-right text-sm font-semibold tabular-nums">{p.checkIns} check-ins</span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">No events held in this period.</p>}
          </InsightCard>

          <InsightCard title="Events" description="Newest first, including the next 30 days. Open one for its full insights.">
            {data.events.length ? (
              <ul className="-mx-3">
                {data.events.map((e) => <EventRow key={e.id} e={e} showProject />)}
              </ul>
            ) : <p className="text-sm text-muted-foreground">No events in this period.</p>}
          </InsightCard>
        </>
      )}
    </div>
  );
}
