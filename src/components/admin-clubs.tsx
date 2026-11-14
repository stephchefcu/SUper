"use client";

// Admin → Clubs: every live club's standing this semester (counted events from check-ins), lowest
// first, so SU can see which clubs need a nudge. Admin → Settings → Club standing edits the rules.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { doc, getDoc } from "firebase/firestore";
import { db, functions } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RowsSkeleton } from "@/components/skeletons";
import { ClubBadge } from "@/components/club-settings";
import { DEFAULT_STANDING, StandingPill, semesterName, type Semester, type StandingRules, type StandingStatus } from "@/components/club-standing";
import { errorText } from "@/lib/errors";

interface TrackerRow {
  projectId: string; name: string; clubType: "group" | "official"; branch: string | null; members: number;
  held: number; counted: number; checkIns: number; lastMs: number; status: StandingStatus;
}
interface Tracker { semester: Semester; rules: StandingRules; clubs: TrackerRow[] }

const FILTERS = [
  { id: "all", label: "All" },
  { id: "below", label: "Below minimum" },
  { id: "minimum", label: "Minimum" },
  { id: "good", label: "Good standing" },
] as const;

export function AdminClubTracker() {
  const [data, setData] = useState<Tracker | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [kind, setKind] = useState<"all" | "official" | "group">("official");

  useEffect(() => {
    httpsCallable<unknown, Tracker>(functions, "adminClubTracker")()
      .then((r) => setData(r.data))
      .catch((e) => setError(errorText(e)));
  }, []);

  const rows = useMemo(() => (data?.clubs || []).filter((c) =>
    (filter === "all" || c.status === filter) && (kind === "all" || c.clubType === kind)), [data, filter, kind]);

  if (error) return <p className="p-6 text-sm text-destructive">{error}</p>;
  if (!data) return <div className="p-6"><RowsSkeleton count={5} /></div>;

  const { rules } = data;
  const counts = { below: 0, minimum: 0, good: 0 };
  data.clubs.filter((c) => kind === "all" || c.clubType === kind).forEach((c) => counts[c.status]++);

  return (
    <div className="space-y-5 p-6">
      <div>
        <h2 className="text-lg font-bold tracking-tight">Club standing · {semesterName(data.semester)}</h2>
        <p className="text-sm text-muted-foreground">
          An event counts once {rules.minCheckIns} people check in. Clubs need {rules.minimum} counted events a semester; {rules.good} is good standing.
          Change the rules in Settings → Club standing.
        </p>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {(["below", "minimum", "good"] as const).map((s) => (
          <button key={s} type="button" onClick={() => setFilter(filter === s ? "all" : s)} aria-pressed={filter === s}
            className={`rounded-2xl border p-4 text-left transition-colors ${filter === s ? "border-primary bg-primary/5" : "border-border hover:bg-muted"}`}>
            <span className="block font-brand text-2xl font-semibold text-heading">{counts[s]}</span>
            <span className="block text-xs font-semibold text-muted-foreground">{FILTERS.find((f) => f.id === s)?.label}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {(["official", "group", "all"] as const).map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
            className={`h-9 rounded-full border px-3.5 text-sm font-semibold transition-colors ${kind === k ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}>
            {k === "official" ? "Official clubs" : k === "group" ? "Student groups" : "All clubs"}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-semibold">Club</th>
              <th scope="col" className="px-4 py-2.5 font-semibold">Counted</th>
              <th scope="col" className="px-4 py-2.5 font-semibold">Held</th>
              <th scope="col" className="px-4 py-2.5 font-semibold">Check-ins</th>
              <th scope="col" className="px-4 py-2.5 font-semibold">Last event</th>
              <th scope="col" className="px-4 py-2.5 font-semibold">Standing</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((c) => (
              <tr key={c.projectId}>
                <td className="px-4 py-2.5">
                  <Link href={`/clubs/${c.projectId}`} className="font-semibold hover:underline">{c.name}</Link>
                  <span className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                    <ClubBadge clubType={c.clubType} /> {c.members} members{c.branch ? ` · ${c.branch}` : ""}
                  </span>
                </td>
                <td className="px-4 py-2.5 font-semibold">{c.counted} / {rules.good}</td>
                <td className="px-4 py-2.5">{c.held}</td>
                <td className="px-4 py-2.5">{c.checkIns}</td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  {c.lastMs ? new Date(c.lastMs).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "None yet"}
                </td>
                <td className="px-4 py-2.5"><StandingPill status={c.status} /></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="p-4 text-muted-foreground">No clubs here.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const field = "mt-1 w-28";

export function StandingRulesEditor({ callAdmin }: { callAdmin: (name: string, data: Record<string, unknown>) => Promise<unknown> }) {
  const [rules, setRules] = useState<StandingRules | null>(null);

  useEffect(() => {
    getDoc(doc(db, "settings", "global"))
      .then((snap) => setRules({ ...DEFAULT_STANDING, ...(snap.data()?.clubStanding || {}) }))
      .catch((e) => toast.error(errorText(e)));
  }, []);

  if (!rules) return <RowsSkeleton count={3} />;
  const num = (k: "minCheckIns" | "minimum" | "good") => (e: React.ChangeEvent<HTMLInputElement>) =>
    setRules({ ...rules, [k]: Number(e.target.value) });
  const day = (k: "fallStart" | "springStart" | "springEnd") => (e: React.ChangeEvent<HTMLInputElement>) =>
    setRules({ ...rules, [k]: e.target.value.slice(5) });
  const asDate = (mmdd: string) => `2000-${mmdd}`;

  const save = async () => {
    if (await callAdmin("adminSetConfig", { key: "standing", value: rules })) toast.success("Club standing rules saved.");
  };

  return (
    <div className="max-w-lg space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block text-sm font-bold">Check-ins for an event to count
          <Input type="number" min={1} max={500} value={rules.minCheckIns} onChange={num("minCheckIns")} className={field} />
        </label>
        <label className="block text-sm font-bold">Minimum events a semester
          <Input type="number" min={0} max={50} value={rules.minimum} onChange={num("minimum")} className={field} />
        </label>
        <label className="block text-sm font-bold">Events for good standing
          <Input type="number" min={1} max={50} value={rules.good} onChange={num("good")} className={field} />
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block text-sm font-bold">Spring starts
          <Input type="date" value={asDate(rules.springStart)} onChange={day("springStart")} className="mt-1" />
        </label>
        <label className="block text-sm font-bold">Spring ends
          <Input type="date" value={asDate(rules.springEnd)} onChange={day("springEnd")} className="mt-1" />
        </label>
        <label className="block text-sm font-bold">Fall starts
          <Input type="date" value={asDate(rules.fallStart)} onChange={day("fallStart")} className="mt-1" />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">Only the day and month are used; fall ends the day before spring starts. Times are Tashkent time.</p>
      <Button onClick={save}>Save</Button>
    </div>
  );
}
