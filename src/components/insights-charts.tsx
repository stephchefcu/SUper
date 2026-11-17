// Small, dependency-free pieces for the insights pages: stat tiles, a bar list, a column chart and the
// event rows shared by the project and admin views. Numbers use the title font; sections are
// separated by a line, not boxed.
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { percent, turnoutLabel, type InsightsEventRow } from "@/lib/insights";
import { intlLocale, t } from "@/i18n/translate";
import { useNow } from "@/lib/use-now";

export function StatTile({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-secondary p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 font-brand text-2xl font-bold tracking-tight">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function InsightCard({ title, description, children, className = "" }: { title: string; description?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 border-t border-border pt-6 ${className}`}>
      <h2 className="font-brand text-[22px] leading-tight font-semibold text-heading">{title}</h2>
      {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

// Horizontal bars, longest first.
export function BarList({ items, empty }: { items: { label: string; count: number }[]; empty: string }) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(...items.map((i) => i.count));
  return (
    <ul className="space-y-2">
      {items.map((i) => (
        <li key={i.label} className="text-sm">
          <div className="flex justify-between gap-3">
            <span className="truncate">{i.label}</span>
            <span className="shrink-0 font-semibold tabular-nums">{i.count}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-secondary">
            <div className="h-full rounded-full bg-primary" style={{ width: `${(i.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

// Vertical columns with a label under the first, middle and last one.
export function Columns({ bins, empty, ariaLabel }: { bins: { label: string; count: number }[]; empty: string; ariaLabel: string }) {
  const total = bins.reduce((s, b) => s + b.count, 0);
  if (total === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(...bins.map((b) => b.count));
  const marks = new Set([0, Math.floor((bins.length - 1) / 2), bins.length - 1]);
  return (
    <div role="img" aria-label={ariaLabel}>
      <div className="flex h-36 items-end gap-1">
        {bins.map((b, i) => (
          <div key={i} className="group relative flex h-full flex-1 items-end" title={`${b.label}: ${b.count}`}>
            <div className={`w-full rounded-t-md ${b.count ? "bg-primary" : "bg-secondary"}`} style={{ height: b.count ? `${Math.max(6, (b.count / max) * 100)}%` : "4px" }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between gap-2 text-xs text-muted-foreground">
        {[...marks].map((i) => <span key={i} className="whitespace-nowrap">{bins[i].label}</span>)}
      </div>
    </div>
  );
}

// Two-part bar, e.g. first-timers vs returning.
export function SplitBar({ a, b }: { a: { label: string; count: number }; b: { label: string; count: number } }) {
  const total = a.count + b.count;
  const pa = total ? Math.round((a.count / total) * 100) : 0;
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-secondary">
        <div className="bg-primary" style={{ width: `${pa}%` }} />
        <div className="bg-primary/30" style={{ width: `${total ? 100 - pa : 0}%` }} />
      </div>
      <div className="mt-2 flex justify-between text-sm">
        <span><span className="mr-1.5 inline-block size-2.5 rounded-full bg-primary" />{a.label} <span className="font-semibold">{a.count}</span></span>
        <span><span className="mr-1.5 inline-block size-2.5 rounded-full bg-primary/30" />{b.label} <span className="font-semibold">{b.count}</span></span>
      </div>
    </div>
  );
}

const date = (ms: number) => new Date(ms).toLocaleDateString(intlLocale(), { dateStyle: "medium" });

// One event: registered vs checked in, turnout, link to its insights.
export function EventRow({ e, showProject = false }: { e: InsightsEventRow; showProject?: boolean }) {
  const now = useNow();
  const past = e.startMs <= now && e.status !== "Cancelled";
  // Past: who came out of who registered. Upcoming: registrations against the seats.
  const fill = past ? (e.checkedIn ? percent(e.checkedIn, e.registered) : 0) : e.capacity ? percent(e.registered, e.capacity) : 0;
  const caption = past
    ? t("insights.came", { came: e.checkedIn, registered: e.registered })
    : e.capacity ? t("insights.registeredOf", { registered: e.registered, capacity: e.capacity }) : t("insights.registered", { registered: e.registered });
  return (
    <li>
      <Link href={`/events/${e.id}/insights`} className="group flex items-center gap-4 rounded-xl px-3 py-3 transition-colors hover:bg-muted">
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold transition-colors group-hover:text-primary">{e.title}</p>
          <p className="truncate text-sm text-muted-foreground">{showProject && e.projectName ? `${e.projectName} · ` : ""}{date(e.startMs)}</p>
        </div>
        <div className="hidden w-40 sm:block">
          <div className="h-2 rounded-full bg-secondary">
            <div className={`h-full rounded-full ${past ? "bg-primary" : "bg-primary/40"}`} style={{ width: `${fill}%` }} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground tabular-nums">{caption}</p>
        </div>
        <span className="w-24 shrink-0 text-right text-sm font-semibold tabular-nums">{turnoutLabel(e)}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}
