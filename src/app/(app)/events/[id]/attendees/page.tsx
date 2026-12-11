"use client";

// Organizers' attendee list (host and co-host officers): who's coming, requests to accept (apply-to-
// join events), answers to the sign-up questions, who has paid the fee (paid in person, ticked here)
// and a hand check-in for someone whose phone died.
import { use, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { httpsCallable } from "firebase/functions";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { toast } from "sonner";
import { functions } from "@/lib/firebase";
import { BackLink, PageHeader, PageMessage } from "@/components/page-header";
import { EventRail } from "@/components/event-rail";
import { RowsSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PersonAvatar } from "@/components/person-avatar";
import { branchGradeLine } from "@/components/branch-grade";
import { errorText } from "@/lib/errors";
import { formatUzs } from "@/lib/money";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";
import { checkInNote } from "@/lib/check-in";
import { useNow } from "@/lib/use-now";
import { ScrollRow } from "@/components/ui/scroll-row";

interface Attendee {
  uid: string; name: string; username: string | null; avatarUrl: string | null; grade: string | null; branch: string | null;
  status: "Registered" | "CheckedIn" | "Waitlisted" | "Applied"; spots: number; guest: string | null; answers: string[];
  paid: boolean; fan: boolean; teamId: string | null; joinedAtMs: number | null; checkedInAtMs: number | null;
}
interface AttendeeList { questions: string[]; price: { amount: number; note: string } | null; startMs?: number | null; endMs?: number | null; attendees: Attendee[] }

const TABS = ["going", "requests", "waitlist"] as const;
type Tab = (typeof TABS)[number];
const time = (ms: number) => formatDate(new Date(ms), { hour: "numeric", minute: "2-digit" });

export default function EventAttendeesPage(props: { params: Promise<{ id: string }> }) {
  const { id } = use(props.params);
  const [data, setData] = useState<AttendeeList | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("going");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const now = useNow();

  const load = useCallback(() => httpsCallable<{ eventId: string }, AttendeeList>(functions, "getEventAttendees")({ eventId: id })
    .then((r) => {
      setData(r.data);
      if (r.data.attendees.some((a) => a.status === "Applied")) setTab((x) => (x === "going" ? "requests" : x));
    })
    .catch((e) => setError(errorText(e))), [id]);
  useEffect(() => { load(); }, [load]);

  const lists = useMemo(() => {
    const all = data?.attendees || [];
    const needle = q.trim().toLowerCase();
    const match = (a: Attendee) => !needle || a.name.toLowerCase().includes(needle) || (a.username || "").toLowerCase().includes(needle);
    return {
      going: all.filter((a) => (a.status === "Registered" || a.status === "CheckedIn") && match(a)),
      requests: all.filter((a) => a.status === "Applied" && match(a)),
      waitlist: all.filter((a) => a.status === "Waitlisted" && match(a)),
    };
  }, [data, q]);

  if (error) return <PageMessage>{error}</PageMessage>;
  // While loading, keep the space for the steps rail so the page doesn't shift when it appears
  if (!data) return <div className="xl:grid xl:grid-cols-[12rem_minmax(0,1fr)] xl:gap-10"><div className="hidden xl:block" /><div className="space-y-6"><RowsSkeleton count={6} /></div></div>;

  const all = data.attendees;
  const going = all.filter((a) => a.status === "Registered" || a.status === "CheckedIn");
  const checkedIn = all.filter((a) => a.status === "CheckedIn").length;
  const paid = going.filter((a) => a.paid).length;

  const act = async (a: Attendee, name: string, payload: Record<string, unknown>, done: string, key = name) => {
    setBusy(a.uid + key);
    try {
      await httpsCallable(functions, name)({ eventId: id, userId: a.uid, ...payload });
      toast.success(done);
      await load();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy("");
    }
  };

  const rows = lists[tab];
  // Outside the check-in window the button is disabled and this line says why.
  const note = data.startMs ? checkInNote(data.startMs, data.endMs, now) : "";
  return (
    <div className="xl:grid xl:grid-cols-[12rem_minmax(0,1fr)] xl:gap-10">
      <aside className="hidden xl:block"><EventRail eventId={id} ended={!!data.endMs && data.endMs <= now} /></aside>
      <div className="min-w-0 space-y-6">
      <BackLink href={`/events/${id}`} label={t("eventForm.backToEvent")} />
      <PageHeader title={t("attendees.title")} description={t("attendees.intro")} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t("attendees.going")} value={going.length} />
        <Stat label={t("attendees.checkedIn")} value={checkedIn} />
        <Stat label={t("attendees.requests")} value={all.filter((a) => a.status === "Applied").length} />
        {data.price ? <Stat label={t("attendees.paid", { amount: formatUzs(data.price.amount) })} value={`${paid} / ${going.length}`} /> : <Stat label={t("attendees.waitlist")} value={all.filter((a) => a.status === "Waitlisted").length} />}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <ScrollRow fade="1.5rem" className="flex gap-1 overflow-x-auto rounded-xl bg-secondary p-1 no-scrollbar" role="tablist">
          {TABS.map((x) => (
            <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors ${tab === x ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
              {t(`attendees.${x}`)} <span className="text-muted-foreground tabular-nums">{lists[x].length}</span>
            </button>
          ))}
        </ScrollRow>
        <div className="relative sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("attendees.search")} aria-label={t("attendees.search")} className="pl-9" />
        </div>
      </div>

      {note && tab === "going" && lists.going.some((a) => a.status === "Registered") && (
        <p role="status" className="rounded-2xl bg-secondary px-4 py-3 text-sm font-semibold">{note}</p>
      )}

      {rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t(`attendees.empty.${tab}`)}</p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
          {rows.map((a) => {
            const expanded = open === a.uid;
            const hasAnswers = data.questions.length > 0 && a.answers.length > 0;
            return (
              <li key={a.uid} className="space-y-3 p-4">
                <div className="flex flex-wrap items-center gap-3">
                  {/* Phones: the name gets its own line, the badges and buttons wrap below it */}
                  <Link href={`/profile/${a.uid}`} className="flex min-w-0 flex-1 basis-full items-center gap-3 hover:underline sm:basis-0">
                    <PersonAvatar name={a.name} src={a.avatarUrl} size={40} />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{a.name || a.username || a.uid}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[branchGradeLine(a), a.guest ? t("attendees.plusOne", { name: a.guest }) : "", a.fan ? t("attendees.walkIn") : ""].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </Link>
                  {a.status === "CheckedIn" && (
                    <span className="rounded-full bg-success/15 px-2.5 py-1 text-xs font-semibold text-success">
                      {t("attendees.inAt", { time: a.checkedInAtMs ? time(a.checkedInAtMs) : "" })}
                    </span>
                  )}
                  {/* Requests show the answers already */}
                  {hasAnswers && tab !== "requests" && (
                    <Button variant="ghost" size="sm" onClick={() => setOpen(expanded ? null : a.uid)} aria-expanded={expanded}>
                      {t("attendees.answers")} <ChevronDown data-icon="inline-end" className={expanded ? "rotate-180" : ""} />
                    </Button>
                  )}
                  {tab === "going" && data.price && (
                    <Button variant={a.paid ? "secondary" : "outline"} size="sm" loading={busy === a.uid + "pay"}
                      onClick={() => act(a, "markAttendee", { action: a.paid ? "unpaid" : "paid" }, a.paid ? t("attendees.markedUnpaid") : t("attendees.markedPaid"), "pay")}>
                      {a.paid ? <><Check data-icon="inline-start" /> {t("attendees.paidShort")}</> : t("attendees.markPaid")}
                    </Button>
                  )}
                  {tab === "going" && a.status === "Registered" && (
                    <Button variant="outline" size="sm" loading={busy === a.uid + "markAttendee"} disabled={!!note}
                      onClick={() => act(a, "markAttendee", { action: "checkIn" }, t("attendees.checkedInToast", { name: a.name }))}>
                      {t("attendees.checkIn")}
                    </Button>
                  )}
                  {tab === "requests" && (
                    <div className="flex gap-2">
                      <Button size="sm" loading={busy === a.uid + "decideEventApplication"}
                        onClick={() => act(a, "decideEventApplication", { accept: true }, t("attendees.accepted", { name: a.name }))}>
                        <Check data-icon="inline-start" /> {t("attendees.accept")}
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy !== ""}
                        onClick={() => act(a, "decideEventApplication", { accept: false }, t("attendees.declined"))}>
                        <X data-icon="inline-start" /> {t("attendees.decline")}
                      </Button>
                    </div>
                  )}
                </div>
                {(expanded || (tab === "requests" && hasAnswers)) && (
                  <dl className="space-y-2 rounded-xl bg-muted/60 p-3 text-sm">
                    {data.questions.map((question, i) => (
                      <div key={i}>
                        <dt className="font-semibold">{question}</dt>
                        <dd className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{a.answers[i] || "—"}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-2xl border border-border p-4">
      <p className="font-brand text-2xl font-bold tracking-tight tabular-nums">{value}</p>
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
    </div>
  );
}
