"use client";

// Admin → Clubs: every live club's standing this semester (counted events from check-ins), lowest
// first, so SU can see which clubs need a nudge. Admin → Settings → Club standing edits the rules.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { db, functions } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RowsSkeleton } from "@/components/skeletons";
import { ClubBadge } from "@/components/club-settings";
import { DEFAULT_STANDING, StandingPill, semesterName, type Semester, type StandingRules, type StandingStatus } from "@/components/club-standing";
import { errorText } from "@/lib/errors";
import { ScrollRow } from "@/components/ui/scroll-row";

interface TrackerRow {
  projectId: string; name: string; clubType: "group" | "official"; branch: string | null; members: number;
  held: number; counted: number; checkIns: number; manual: number; lastMs: number; status: StandingStatus; checked: boolean;
}
interface Tracker { semester: Semester; rules: StandingRules; clubs: TrackerRow[] }

// Check-ins an officer added by hand (from the guest list) rather than a ticket or door scan. Mostly
// by hand is worth a look: standing could be padded with friends who never came.
const mostlyByHand = (c: { checkIns: number; manual: number }) => c.manual >= 3 && c.manual * 2 > c.checkIns;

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
  const [kind, setKind] = useState<"all" | "official" | "group" | "unchecked" | "byHand">("all");
  const [editing, setEditing] = useState<TrackerRow | null>(null);

  const load = () => httpsCallable<unknown, Tracker>(functions, "adminClubTracker")()
    .then((r) => setData(r.data))
    .catch((e) => setError(errorText(e)));
  useEffect(() => { load(); }, []);

  const ofKind = (c: TrackerRow) => kind === "all" || (kind === "unchecked" ? !c.checked : kind === "byHand" ? mostlyByHand(c) : c.clubType === kind);
  const rows = useMemo(() => (data?.clubs || []).filter((c) =>
    (filter === "all" || c.status === filter) && ofKind(c)), [data, filter, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <p className="p-6 text-sm text-destructive">{error}</p>;
  if (!data) return <div className="p-6"><RowsSkeleton count={5} /></div>;

  const { rules } = data;
  const counts = { below: 0, minimum: 0, good: 0 };
  data.clubs.filter(ofKind).forEach((c) => counts[c.status]++);
  const unchecked = data.clubs.filter((c) => !c.checked).length;
  const byHand = data.clubs.filter(mostlyByHand).length;

  return (
    <div className="space-y-5 p-5 md:p-6">
      <div>
        <h2 className="text-lg font-bold tracking-tight">Club standing · {semesterName(data.semester)}</h2>
        <p className="text-sm text-muted-foreground">
          An event counts once {rules.minCheckIns} people check in. Clubs need {rules.minimum} counted events a semester; {rules.good} is good standing.
          Change the rules in Settings → Club standing. &ldquo;By hand&rdquo; counts check-ins an officer added from the guest list instead of a ticket or door scan.
        </p>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {(["below", "minimum", "good"] as const).map((s) => (
          <button key={s} type="button" onClick={() => setFilter(filter === s ? "all" : s)} aria-pressed={filter === s}
            className={`rounded-2xl border p-4 text-left transition-colors ${filter === s ? "border-primary bg-primary/5" : "border-border hover:bg-muted"}`}>
            <span className="block font-brand text-2xl font-bold tracking-tight">{counts[s]}</span>
            <span className="block text-xs font-semibold text-muted-foreground">{FILTERS.find((f) => f.id === s)?.label}</span>
          </button>
        ))}
      </div>

      {/* One scrolling row on phones, wrapping from tablet up */}
      <ScrollRow className="-mx-5 flex gap-2 overflow-x-auto px-5 no-scrollbar md:mx-0 md:flex-wrap md:px-0">
        {(["all", "official", "group", "unchecked", "byHand"] as const).map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
            className={`h-9 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold transition-colors ${kind === k ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground"}`}>
            {k === "official" ? "Official clubs" : k === "group" ? "Student groups" : k === "unchecked" ? `Not checked yet (${unchecked})` : k === "byHand" ? `Mostly by hand (${byHand})` : "All clubs"}
          </button>
        ))}
      </ScrollRow>

      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-muted/50 text-left text-xs whitespace-nowrap text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-semibold">Club</th>
              <th scope="col" className="px-4 py-2.5 font-semibold">Counted</th>
              <th scope="col" className="px-4 py-2.5 font-semibold">Check-ins</th>
              {/* Least needed: only on wide screens, so Standing and Check stay in view on a laptop */}
              <th scope="col" className="hidden px-4 py-2.5 font-semibold 2xl:table-cell">Last event</th>
              <th scope="col" className="px-4 py-2.5 font-semibold">Standing</th>
              <th scope="col" className="px-4 py-2.5"><span className="sr-only">Edit</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((c) => (
              <tr key={c.projectId}>
                <td className="px-4 py-2.5">
                  <Link href={`/clubs/${c.projectId}`} className="font-semibold hover:underline">{c.name}</Link>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <ClubBadge clubType={c.clubType} /> {c.members} members{c.branch ? ` · ${c.branch}` : ""}
                  </span>
                </td>
                <td className="px-4 py-2.5 whitespace-nowrap">
                  <span className="font-semibold">{c.counted} / {rules.good}</span>
                  <span className="block text-xs text-muted-foreground">{c.held} held</span>
                </td>
                <td className="px-4 py-2.5 whitespace-nowrap">
                  {c.checkIns}
                  {c.manual > 0 && (
                    <span className={`block text-xs ${mostlyByHand(c) ? "font-semibold text-warning" : "text-muted-foreground"}`}>{c.manual} by hand</span>
                  )}
                </td>
                <td className="hidden px-4 py-2.5 whitespace-nowrap text-muted-foreground 2xl:table-cell">
                  {c.lastMs ? new Date(c.lastMs).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "None yet"}
                </td>
                <td className="px-4 py-2.5"><StandingPill status={c.status} /></td>
                <td className="px-4 py-2.5 text-right">
                  <Button size="sm" variant={c.checked ? "ghost" : "outline"} onClick={() => setEditing(c)}>{c.checked ? "Edit" : "Check"}</Button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="p-4 text-muted-foreground">No clubs here.</td></tr>}
          </tbody>
        </table>
      </div>
      {editing && <ClubEditor club={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

/** Set a club's kind and President (clubs made before kinds and officer titles existed). */
function ClubEditor({ club, onClose, onSaved }: { club: TrackerRow; onClose: () => void; onSaved: () => void }) {
  const [clubType, setClubType] = useState(club.clubType);
  const [leaders, setLeaders] = useState<{ uid: string; name: string; president: boolean }[] | null>(null);
  const [president, setPresident] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const snap = await getDocs(query(collection(db, `projects/${club.projectId}/members`), where("role", "==", "Leader")));
      const profiles = await Promise.all(snap.docs.map((m) => getDoc(doc(db, "users", m.id))));
      const list = snap.docs.map((m, i) => ({
        uid: m.id, name: profiles[i].data()?.fullName || profiles[i].data()?.username || m.id,
        president: m.data().officerTitle === "President", joinedMs: m.data().joinedAt?.toMillis?.() ?? 0,
      })).sort((a, b) => a.joinedMs - b.joinedMs);
      setLeaders(list);
      setPresident((list.find((l) => l.president) || list[0])?.uid || "");
    })().catch((e) => toast.error(errorText(e)));
  }, [club.projectId]);

  const save = async () => {
    setBusy(true);
    try {
      await httpsCallable(functions, "adminUpdateClub")({ projectId: club.projectId, clubType, ...(president ? { presidentId: president } : {}) });
      toast.success(`${club.name} saved.`);
      onSaved();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{club.name}</DialogTitle></DialogHeader>
        <div className="space-y-5">
          <div className="space-y-2">
            <p className="text-sm font-semibold">Kind</p>
            <div className="flex gap-2">
              {(["official", "group"] as const).map((k) => (
                <button key={k} type="button" onClick={() => setClubType(k)} aria-pressed={clubType === k}
                  className={`h-9 rounded-full border px-3.5 text-sm font-semibold ${clubType === k ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground"}`}>
                  {k === "official" ? "Official club" : "Student group"}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Official clubs&apos; events go live without review and count for standing. Student groups&apos; events wait for SU.</p>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-semibold">President</p>
            {!leaders ? <RowsSkeleton count={2} /> : leaders.length === 0 ? <p className="text-sm text-muted-foreground">This club has no officers.</p> : (
              <div className="space-y-1">
                {leaders.map((l) => (
                  <label key={l.uid} className="flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-muted">
                    <input type="radio" name="president" checked={president === l.uid} onChange={() => setPresident(l.uid)} className="accent-primary" />
                    <span className="text-sm font-medium">{l.name}</span>
                  </label>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">The other officers stay officers. The President can reassign titles later.</p>
          </div>
          <Button className="w-full" loading={busy} onClick={save}>Save and mark checked</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Admin → Settings → Features: turn parts of SUper on when SU is ready to run them. */
export function FeaturesEditor({ callAdmin }: { callAdmin: (name: string, data: Record<string, unknown>) => Promise<unknown> }) {
  const [f, setF] = useState<{ groupsNeedReview: boolean; budgets: boolean; standing: boolean } | null>(null);
  useEffect(() => {
    getDoc(doc(db, "settings", "global"))
      .then((snap) => { const x = snap.data()?.features || {}; setF({ groupsNeedReview: x.groupsNeedReview === true, budgets: x.budgets === true, standing: x.standing === true }); })
      .catch((e) => toast.error(errorText(e)));
  }, []);
  if (!f) return <RowsSkeleton count={3} />;
  const rows = [
    { key: "groupsNeedReview", title: "Student groups wait for review", hint: "New student groups go live only after SU approves them. Turn on while nobody can handle reports within a day." },
    { key: "standing", title: "Club standing for officers", hint: "Shows the Standing tab (counted events, member attendance) on each club's Manage page. Turn on once SU has announced the rules." },
    { key: "budgets", title: "Club budgets", hint: "Shows the Budget tab where officers send requests and receipts to Admin → Finance. Turn on once SU Finance will answer them." },
  ] as const;
  const save = async () => {
    if (await callAdmin("adminSetConfig", { key: "features", value: f })) toast.success("Saved. Students see the change after reloading SUper.");
  };
  return (
    <div className="max-w-xl space-y-4">
      <div className="divide-y divide-border rounded-2xl border border-border px-4">
        {rows.map((r) => (
          <div key={r.key} className="flex items-center justify-between gap-4 py-3">
            <div>
              <p className="text-sm font-semibold">{r.title}</p>
              <p className="text-sm text-muted-foreground">{r.hint}</p>
            </div>
            <Switch checked={f[r.key]} aria-label={r.title} onCheckedChange={(v) => setF({ ...f, [r.key]: !!v })} />
          </div>
        ))}
      </div>
      <Button onClick={save}>Save</Button>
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
