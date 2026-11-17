"use client";

import { use, useEffect, useState } from "react";
import { BackLink, PageHeader, PageMessage } from "@/components/page-header";
import { InsightsSkeleton } from "@/components/skeletons";
import { EventRow, InsightCard, StatTile } from "@/components/insights-charts";
import { getProjectInsights, percent, type ProjectInsights } from "@/lib/insights";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";
import { useNow } from "@/lib/use-now";

export default function ProjectInsightsPage(props: { params: Promise<{ id: string }> }) {
  const now = useNow();
  const params = use(props.params);
  const [data, setData] = useState<ProjectInsights | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    getProjectInsights(params.id).then(setData).catch((e) => setError(errorText(e, t("eventInsights.loadFailed"))));
  }, [params.id]);

  if (error) return <PageMessage>{error}</PageMessage>;
  if (!data) return <InsightsSkeleton />;

  const past = data.events.filter((e) => e.startMs <= now);
  const upcoming = data.events.filter((e) => e.startMs > now && e.status !== "Cancelled").reverse();

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <BackLink href={`/clubs/${data.project.id}`} label={data.project.name || t("projectInsights.project")} />
      <PageHeader title={t("eventInsights.title")} description={t("projectInsights.intro", { name: data.project.name })} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t("projectInsights.held")} value={data.eventsHeld} hint={data.upcoming ? t("projectInsights.comingUpCount", { count: data.upcoming }) : t("projectInsights.noneComingUp")} />
        <StatTile label={t("projectInsights.reached")} value={data.uniqueAttendees} hint={t("projectInsights.checkIns", { count: data.totalCheckIns })} />
        <StatTile label={t("projectInsights.cameBack")} value={data.repeatAttendees} hint={data.uniqueAttendees ? t("projectInsights.repeatPercent", { percent: percent(data.repeatAttendees, data.uniqueAttendees) }) : t("projectInsights.repeat")} />
        <StatTile label={t("projectInsights.averageTurnout")} value={data.averageTurnout === null ? "-" : `${Math.round(data.averageTurnout * 100)}%`} hint={t("projectInsights.followers", { count: data.project.followers })} />
      </div>

      {upcoming.length > 0 && (
        <InsightCard title={t("projectInsights.comingUp")} description={t("projectInsights.comingUpHint")}>
          <ul className="-mx-3">{upcoming.map((e) => <EventRow key={e.id} e={e} />)}</ul>
        </InsightCard>
      )}

      <InsightCard title={t("projectInsights.past")} description={t("projectInsights.pastHint")}>
        {past.length ? (
          <ul className="-mx-3">{past.map((e) => <EventRow key={e.id} e={e} />)}</ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("projectInsights.noPast")}</p>
        )}
      </InsightCard>
    </div>
  );
}
