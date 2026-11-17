"use client";

// Club standing (SU rule): an event counts for its club once enough people check in, and a club needs
// a minimum number of counted events each semester (more for good standing). Officers see their
// club's standing and each member's attendance on the club's Manage page; admins see every club in
// Admin → Clubs. The numbers and semester dates come from Admin → Settings → Club standing.
import Link from "next/link";
import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { Check, X } from "lucide-react";
import { functions } from "@/lib/firebase";
import { Progress } from "@/components/ui/progress";
import { PersonAvatar } from "@/components/person-avatar";
import { RowsSkeleton } from "@/components/skeletons";
import { branchGradeLine } from "@/components/branch-grade";
import { officerTitleKey } from "@/lib/projects";
import { errorText } from "@/lib/errors";
import { intlLocale, t } from "@/i18n/translate";
import { useNow } from "@/lib/use-now";

export type StandingStatus = "good" | "minimum" | "below";
export interface StandingRules { minCheckIns: number; minimum: number; good: number; fallStart: string; springStart: string; springEnd: string }
/** Matches the server's defaults until an admin changes them. */
export const DEFAULT_STANDING: StandingRules = { minCheckIns: 5, minimum: 2, good: 4, fallStart: "09-01", springStart: "02-01", springEnd: "06-30" };
export interface Semester { season: "fall" | "spring"; year: number; startMs: number; endMs: number }

interface ClubStanding {
  semester: Semester;
  rules: StandingRules;
  counted: number;
  status: StandingStatus;
  events: { eventId: string; title: string; startMs: number; checkedIn: number; counts: boolean }[];
  members: {
    uid: string; name: string; role: "Leader" | "Member"; officerTitle: string | null;
    grade: string | null; branch: string | null; attended: number; lastMs: number | null;
  }[];
}

const STATUS_CLASS: Record<StandingStatus, string> = {
  good: "bg-success/15 text-success",
  minimum: "bg-gold-tint text-gold-foreground dark:text-gold",
  below: "bg-destructive/10 text-destructive",
};

export function StandingPill({ status }: { status: StandingStatus }) {
  return <span className={`inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_CLASS[status]}`}>{t(`standing.status.${status}`)}</span>;
}

export const semesterName = (s: Semester) => t(`standing.season.${s.season}`, { year: s.year });

const shortDate = (ms: number) => new Date(ms).toLocaleDateString(intlLocale(), { day: "numeric", month: "short" });

export function ClubStandingPanel({ projectId }: { projectId: string }) {
  const now = useNow();
  const [data, setData] = useState<ClubStanding | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    httpsCallable<{ projectId: string }, ClubStanding>(functions, "getClubStanding")({ projectId })
      .then((r) => setData(r.data))
      .catch((e) => setError(errorText(e)));
  }, [projectId]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return <RowsSkeleton count={4} />;

  const { rules, semester } = data;
  const daysLeft = Math.max(0, Math.ceil((semester.endMs - now) / 86_400_000));
  const toGood = Math.max(0, rules.good - data.counted);
  const neverCame = data.members.filter((m) => m.attended === 0).length;

  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-brand text-[22px] leading-tight font-semibold text-heading">{t("standing.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("standing.rule", { checkIns: rules.minCheckIns, minimum: rules.minimum, good: rules.good })}</p>
      </div>

      <section className="max-w-2xl rounded-2xl border border-border p-5" aria-label={t("standing.summary")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-muted-foreground">
            {semesterName(semester)} · {daysLeft > 0 ? t("standing.daysLeft", { n: daysLeft }) : t("standing.semesterOver")}
          </p>
          <StandingPill status={data.status} />
        </div>
        <p className="mt-2 font-brand text-3xl font-semibold text-heading">
          {t("standing.countedOf", { counted: data.counted, good: rules.good })}
        </p>
        <Progress value={Math.min(100, (data.counted / Math.max(1, rules.good)) * 100)} className="mt-3" aria-label={t("standing.countedOf", { counted: data.counted, good: rules.good })} />
        <p className="mt-2 text-sm text-muted-foreground">
          {toGood === 0 ? t("standing.reachedGood") : t("standing.toGood", { n: toGood })}
        </p>
      </section>

      <section className="max-w-2xl space-y-3">
        <h3 className="font-semibold">{t("standing.eventsTitle")}</h3>
        {data.events.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("standing.noEvents")}</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
            {data.events.map((e) => (
              <li key={e.eventId} className="flex items-center gap-3 px-4 py-3">
                <span className={`flex size-7 shrink-0 items-center justify-center rounded-full ${e.counts ? "bg-success text-white" : "bg-muted text-muted-foreground"}`}>
                  {e.counts ? <Check className="size-4" strokeWidth={3} /> : <X className="size-4" />}
                </span>
                <span className="min-w-0 flex-1">
                  <Link href={`/events/${e.eventId}`} className="block truncate text-sm font-semibold hover:underline">{e.title}</Link>
                  <span className="block text-xs text-muted-foreground">
                    {shortDate(e.startMs)} · {e.counts
                      ? t("standing.checkedIn", { n: e.checkedIn })
                      : t("standing.didntCount", { n: e.checkedIn, need: rules.minCheckIns })}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h3 className="font-semibold">{t("standing.attendanceTitle")}</h3>
          <p className="text-sm text-muted-foreground">
            {t("standing.attendanceHint", { events: data.events.length })}
            {neverCame > 0 && ` ${t("standing.neverCame", { n: neverCame })}`}
          </p>
        </div>
        <div className="overflow-x-auto rounded-2xl border border-border">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-semibold">{t("standing.member")}</th>
                <th scope="col" className="px-4 py-2.5 font-semibold">{t("standing.attended")}</th>
                <th scope="col" className="px-4 py-2.5 font-semibold">{t("standing.lastCheckIn")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.members.map((m) => (
                <tr key={m.uid}>
                  <td className="px-4 py-2.5">
                    <Link href={`/profile/${m.uid}`} className="flex items-center gap-3 hover:underline">
                      <PersonAvatar name={m.name} size={32} />
                      <span className="min-w-0">
                        <span className="block font-semibold">{m.name || t("manage.thisMember")}</span>
                        <span className="block text-xs text-muted-foreground">
                          {[m.role === "Leader" ? t(`clubs.titles.${officerTitleKey(m.officerTitle || "Officer")}`) : "", branchGradeLine(m)].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 font-semibold">
                    {t("standing.attendedOf", { n: m.attended, total: data.events.length })}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">{m.lastMs ? shortDate(m.lastMs) : t("standing.never")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
