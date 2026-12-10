"use client";

// Your activity record for university applications (Common App activities, CVs): only what SUper
// verified — events you were checked in at, events your projects held, and your projects. Print →
// Save as PDF keeps it as a file; "Copy as text" gives lines ready to paste.
import Link from "next/link";
import { useEffect, useState } from "react";
import { Award, Copy, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { BackLink, PageHeader, PageMessage } from "@/components/page-header";
import { DetailSkeleton } from "@/components/skeletons";
import { errorText } from "@/lib/errors";
import { getActivityRecord, type ActivityRecord } from "@/lib/events";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";

const day = (ms: number | null) => ms ? formatDate(new Date(ms), { day: "numeric", month: "short", year: "numeric" }) : "";

export default function ActivityRecordPage() {
  const [record, setRecord] = useState<ActivityRecord | null | undefined>(undefined);
  useEffect(() => {
    getActivityRecord().then(setRecord).catch((e) => { toast.error(errorText(e, t("record.failed"))); setRecord(null); });
  }, []);

  if (record === undefined) return <DetailSkeleton />;
  if (!record) return <PageMessage>{t("record.failed")}</PageMessage>;
  const { totals } = record;

  const asText = () => [
    `${record.name} · ${t("record.title")} (SUper, SATashkent Student Union)`,
    t("record.summary", { events: totals.eventsAttended, hours: totals.hours, organized: totals.eventsOrganized, people: totals.peopleReached }),
    "",
    ...(record.projects.length ? [t("record.projects"), ...record.projects.map((p) => `- ${p.roleTitle || t(`record.role.${p.role}`)}, ${p.name}${p.sinceMs ? ` (${t("record.since", { date: day(p.sinceMs) })})` : ""}`), ""] : []),
    ...(record.organized.length ? [t("record.organized"), ...record.organized.map((e) => `- ${day(e.startMs)}: ${e.title} (${e.project}), ${t("record.checkedIn", { count: e.checkedIn })}`), ""] : []),
    ...(record.attended.length ? [t("record.attended"), ...record.attended.map((e) => `- ${day(e.startMs)}: ${e.title}${e.host ? ` (${e.host})` : ""}, ${t("record.hours", { n: e.hours })}`)] : []),
  ].join("\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asText());
      toast.success(t("record.copied"));
    } catch {
      toast.error(t("record.copyFailed"));
    }
  };

  const empty = !record.attended.length && !record.organized.length && !record.projects.length;
  return (
    // A document to read and print: centered on the page
    <div className="mx-auto max-w-3xl space-y-8">
      <div className="print:hidden"><BackLink href="/profile" label={t("nav.myProfile")} /></div>
      <PageHeader title={t("record.title")} description={t("record.description")}
        actions={!empty && (
          <div className="flex gap-2 print:hidden">
            <Button variant="outline" onClick={copy}><Copy data-icon="inline-start" /> {t("record.copy")}</Button>
            <Button onClick={() => window.print()}><Printer data-icon="inline-start" /> {t("record.print")}</Button>
          </div>
        )} />

      <div className="rounded-2xl border border-border bg-card p-6 md:p-8 print:border-0 print:p-0">
        <div className="flex items-center gap-3 border-b border-border pb-5">
          {/* eslint-disable-next-line @next/next/no-img-element -- static brand art */}
          <img src="/brand/seal.svg" alt="" className="size-12" />
          <div className="min-w-0 leading-tight">
            <p className="font-brand text-2xl font-bold tracking-tight">{record.name}</p>
            <p className="text-sm text-muted-foreground">@{record.username} · {t("record.generated", { date: day(record.generatedAt) })}</p>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-4 py-6 sm:grid-cols-4">
          {([["eventsAttended", totals.eventsAttended], ["hours", totals.hours], ["eventsOrganized", totals.eventsOrganized], ["peopleReached", totals.peopleReached]] as const).map(([k, v]) => (
            <div key={k} className="rounded-2xl bg-muted p-4">
              <dt className="text-xs font-semibold text-muted-foreground">{t(`record.totals.${k}`)}</dt>
              <dd className="font-brand text-3xl font-bold tracking-tight">{v}</dd>
            </div>
          ))}
        </dl>

        {empty ? (
          <p className="text-sm text-muted-foreground">{t("record.empty")} <Link href="/events" className="font-semibold text-primary hover:underline">{t("record.findEvents")}</Link></p>
        ) : (
          <div className="space-y-8">
            {record.projects.length > 0 && (
              <RecordSection title={t("record.projects")}>
                {record.projects.map((p) => (
                  <Row key={p.projectId} main={p.name} sub={p.roleTitle || t(`record.role.${p.role}`)} side={p.sinceMs ? t("record.since", { date: day(p.sinceMs) }) : ""} />
                ))}
              </RecordSection>
            )}
            {record.organized.length > 0 && (
              <RecordSection title={t("record.organized")}>
                {record.organized.map((e) => (
                  <Row key={e.eventId} main={e.title} sub={e.project} side={`${day(e.startMs)} · ${t("record.checkedIn", { count: e.checkedIn })}`} href={`/events/${e.eventId}/certificate`} />
                ))}
              </RecordSection>
            )}
            {record.attended.length > 0 && (
              <RecordSection title={t("record.attended")}>
                {record.attended.map((e) => (
                  <Row key={e.eventId} main={e.title} sub={e.host} side={`${day(e.startMs)} · ${t("record.hours", { n: e.hours })}`} href={`/events/${e.eventId}/certificate`} />
                ))}
              </RecordSection>
            )}
          </div>
        )}
        <p className="mt-8 border-t border-border pt-4 text-xs text-muted-foreground">{t("record.verifiedNote")}</p>
      </div>
    </div>
  );
}

function RecordSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="break-inside-avoid">
      <h2 className="mb-2 font-brand text-xl font-bold tracking-tight">{title}</h2>
      <ul className="divide-y divide-border">{children}</ul>
    </section>
  );
}

function Row({ main, sub, side, href }: { main: string; sub: string; side: string; href?: string }) {
  return (
    <li className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="min-w-0">
        <p className="font-semibold">{main}</p>
        {sub && <p className="text-sm text-muted-foreground">{sub}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-3 text-sm text-muted-foreground">
        <span>{side}</span>
        {href && (
          <Link href={href} className="inline-flex items-center gap-1 font-semibold text-primary hover:underline print:hidden">
            <Award className="size-3.5" /> {t("record.certificate")}
          </Link>
        )}
      </div>
    </li>
  );
}
