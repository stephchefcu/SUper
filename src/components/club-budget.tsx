"use client";

// Club budgets, record-only: officers ask SU for money (a request) or log what they spent with a photo
// of the receipt (an expense); SU Finance approves or declines each line by hand in Admin → Finance.
// Nothing here moves money.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { Receipt, Trash2, Wallet } from "lucide-react";
import { functions } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ImageUpload } from "@/components/image-upload";
import { StorageImage } from "@/components/storage-image";
import { RowsSkeleton } from "@/components/skeletons";
import { EmptyState } from "@/components/empty-state";
import { confirmAction } from "@/components/app-dialogs";
import { errorText } from "@/lib/errors";
import { formatUzs } from "@/lib/money";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";
import { FilterSelect } from "@/components/filter-select";

export interface BudgetLine {
  id: string; projectId: string; clubName: string; kind: "request" | "expense"; title: string; amount: number; note: string;
  receiptUrl: string | null; eventId: string | null; status: "Pending" | "Approved" | "Declined";
  createdBy: string; createdAtMs: number | null; decisionNote: string; decidedAtMs: number | null;
}

const STATUS_CLASS = {
  Pending: "bg-secondary text-secondary-foreground",
  Approved: "bg-success/15 text-success",
  Declined: "bg-destructive/10 text-destructive",
};
const day = (ms: number | null) => (ms ? formatDate(new Date(ms), { day: "numeric", month: "short" }) : "");

interface FeeRow { eventId: string; title: string; startMs: number | null; price: number; paid: number; total: number }

export function ClubBudgetPanel({ projectId }: { projectId: string }) {
  const [lines, setLines] = useState<BudgetLine[] | null>(null);
  const [events, setEvents] = useState<{ id: string; title: string; startMs: number | null }[]>([]);
  const [fees, setFees] = useState<FeeRow[]>([]);
  const [eventId, setEventId] = useState("");
  const [kind, setKind] = useState<"request" | "expense">("request");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [receiptUrl, setReceiptUrl] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => httpsCallable<{ projectId: string }, { lines: BudgetLine[]; events: { id: string; title: string; startMs: number | null }[]; fees: FeeRow[] }>(functions, "listClubBudget")({ projectId })
    .then((r) => { setLines(r.data.lines); setEvents(r.data.events || []); setFees(r.data.fees || []); })
    .catch((e) => toast.error(errorText(e))), [projectId]);
  useEffect(() => { load(); }, [load]);

  const add = async () => {
    if (!title.trim() || !(Number(amount) > 0)) { toast.error(t("budget.fillIn")); return; }
    if (kind === "expense" && !receiptUrl) { toast.error(t("server.errors.receiptRequired")); return; }
    setBusy(true);
    try {
      await httpsCallable(functions, "addBudgetLine")({ projectId, kind, title: title.trim(), amount: Math.round(Number(amount)), note: note.trim(), receiptUrl: kind === "expense" ? receiptUrl : "", eventId: eventId || null });
      toast.success(t("budget.sent"));
      setTitle(""); setAmount(""); setNote(""); setReceiptUrl(""); setEventId("");
      await load();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const withdraw = async (line: BudgetLine) => {
    if (!await confirmAction({ title: t("budget.withdrawTitle"), description: line.title, confirmLabel: t("budget.withdraw"), cancelLabel: t("common.cancel"), destructive: true })) return;
    try {
      await httpsCallable(functions, "withdrawBudgetLine")({ lineId: line.id });
      await load();
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const sum = (k: "request" | "expense", s: BudgetLine["status"]) => (lines || []).filter((l) => l.kind === k && l.status === s).reduce((n, l) => n + l.amount, 0);
  const approved = sum("request", "Approved");
  const spent = sum("expense", "Approved");
  const collected = fees.reduce((n, f) => n + f.total, 0);
  const eventTitle = (id: string | null) => (id ? events.find((e) => e.id === id)?.title || "" : "");

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-lg font-bold tracking-tight">{t("budget.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("budget.intro")}</p>
      </div>

      <div className="grid max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label={t("budget.approved")} value={formatUzs(approved)} />
        <Tile label={t("budget.spent")} value={formatUzs(spent)} />
        <Tile label={t("budget.left")} value={formatUzs(Math.max(0, approved - spent))} />
        <Tile label={t("budget.feesCollected")} value={formatUzs(collected)} />
      </div>
      {fees.length > 0 && (
        <section className="max-w-2xl space-y-2">
          <h3 className="font-semibold">{t("budget.feesTitle")}</h3>
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {fees.map((f) => (
              <li key={f.eventId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <Link href={`/events/${f.eventId}/attendees`} className="min-w-0 font-semibold hover:underline">{f.title}</Link>
                <span className="text-muted-foreground">{t("budget.feesLine", { paid: f.paid, price: formatUzs(f.price) })} = <span className="font-semibold text-foreground">{formatUzs(f.total)}</span></span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t("budget.feesHint")}</p>
        </section>
      )}

      <section className="max-w-2xl space-y-4 rounded-2xl border border-border p-5">
        <div className="inline-flex rounded-xl bg-secondary p-1" role="radiogroup" aria-label={t("budget.kind")}>
          {(["request", "expense"] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
              className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${kind === k ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
              {t(`budget.kinds.${k}`)}
            </button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">{t(`budget.kindHint.${kind}`)}</p>
        <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
          <label className="block text-sm font-semibold">{t("budget.what")}
            <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={t(`budget.whatPlaceholder.${kind}`)} className="mt-1.5" />
          </label>
          <label className="block text-sm font-semibold">{t("budget.amount")}
            <Input type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} className="mt-1.5" />
          </label>
        </div>
        {events.length > 0 && (
          <label className="block text-sm font-semibold">{t("budget.forEvent")}
            <FilterSelect label={t("budget.forEvent")} value={eventId} onChange={setEventId} className="mt-1.5 font-normal sm:w-full"
              options={[{ value: "", label: t("budget.noEvent") }, ...events.map((e) => ({ value: e.id, label: `${e.title}${e.startMs ? ` · ${day(e.startMs)}` : ""}` }))]} />
          </label>
        )}
        <label className="block text-sm font-semibold">{t("budget.note")}
          <Textarea value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} className="mt-1.5 font-normal" />
        </label>
        {kind === "expense" && (
          <div>
            <p className="mb-1.5 text-sm font-semibold">{t("budget.receipt")}</p>
            <ImageUpload value={receiptUrl} onChange={setReceiptUrl} maxSizeMB={5} folder="receipts" />
          </div>
        )}
        <Button onClick={add} loading={busy}>{t("budget.send")}</Button>
      </section>

      <section className="space-y-3">
        <h3 className="font-semibold">{t("budget.history")}</h3>
        {!lines ? <RowsSkeleton count={3} /> : lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("budget.none")}</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
            {lines.map((l) => (
              <li key={l.id} className="flex flex-wrap items-start gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{l.title}</p>
                  <p className="text-xs text-muted-foreground">{t(`budget.kinds.${l.kind}`)} · {day(l.createdAtMs)}{eventTitle(l.eventId) ? ` · ${eventTitle(l.eventId)}` : ""}{l.note ? ` · ${l.note}` : ""}</p>
                  {l.decisionNote && <p className="mt-1 text-sm">{t("budget.financeSaid", { note: l.decisionNote })}</p>}
                  {l.receiptUrl && <a href={l.receiptUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"><Receipt className="size-3.5" /> {t("budget.viewReceipt")}</a>}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold tabular-nums">{formatUzs(l.amount)}</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_CLASS[l.status]}`}>{t(`budget.status.${l.status}`)}</span>
                  {l.status === "Pending" && (
                    <Button variant="ghost" size="icon-sm" aria-label={t("budget.withdraw")} onClick={() => withdraw(l)}><Trash2 /></Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border p-4">
      <p className="font-brand text-lg font-bold tracking-tight tabular-nums sm:text-xl">{value}</p>
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
    </div>
  );
}

/** Admin → Finance (English, like the rest of Admin): approve or decline each budget line. */
export function AdminFinanceView() {
  const [status, setStatus] = useState<"Pending" | "Decided">("Pending");
  const [lines, setLines] = useState<BudgetLine[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");

  const load = useCallback(() => {
    return httpsCallable<{ status: string }, { lines: BudgetLine[] }>(functions, "adminBudgetQueue")({ status })
      .then((r) => setLines(r.data.lines)).catch((e) => toast.error(errorText(e)));
  }, [status]);
  useEffect(() => { load(); }, [load]);

  const decide = async (line: BudgetLine, approve: boolean) => {
    const note = (notes[line.id] || "").trim();
    if (!approve && !note) { toast.error("Write why it's declined; the club sees this."); return; }
    setBusy(line.id);
    try {
      await httpsCallable(functions, "adminDecideBudgetLine")({ lineId: line.id, approve, note });
      toast.success(approve ? "Approved." : "Declined.");
      await load();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-5 p-6">
      <div>
        <h2 className="text-lg font-bold tracking-tight">Finance</h2>
        <p className="text-sm text-muted-foreground">Clubs&apos; budget requests and expenses with receipts. Approving only records the decision; money is handled outside SUper.</p>
      </div>
      <div className="flex gap-2">
        {(["Pending", "Decided"] as const).map((s) => (
          <button key={s} type="button" onClick={() => { setStatus(s); setLines(null); }} aria-pressed={status === s}
            className={`h-9 rounded-full border px-3.5 text-sm font-semibold transition-colors ${status === s ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground"}`}>
            {s === "Pending" ? "Waiting" : "Decided"}
          </button>
        ))}
      </div>
      {!lines ? <RowsSkeleton count={4} /> : lines.length === 0 ? (
        <EmptyState compact icon={Wallet} title={status === "Pending" ? "Nothing waiting" : "No decisions yet"}
          description={status === "Pending" ? "Budget requests and expenses that clubs send show up here." : "Requests you approve or decline are listed here."} />
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
          {lines.map((l) => (
            <li key={l.id} className="grid gap-4 p-4 sm:grid-cols-[1fr_auto]">
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-semibold text-muted-foreground">
                  <Link href={`/clubs/${l.projectId}`} className="hover:underline">{l.clubName}</Link> · {l.kind === "request" ? "Budget request" : "Expense"} · {day(l.createdAtMs)}
                </p>
                <p className="font-semibold">{l.title} · <span className="tabular-nums">{formatUzs(l.amount)}</span></p>
                {l.note && <p className="text-sm text-muted-foreground">{l.note}</p>}
                {l.status !== "Pending" && (
                  <p className="text-sm"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLASS[l.status]}`}>{l.status}</span> {l.decisionNote}</p>
                )}
                {l.status === "Pending" && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    <Input value={notes[l.id] || ""} onChange={(e) => setNotes((n) => ({ ...n, [l.id]: e.target.value }))} maxLength={500}
                      placeholder="Note to the club (required to decline)" aria-label="Note to the club" className="min-w-0 flex-1 sm:max-w-sm" />
                    <Button size="sm" loading={busy === l.id} onClick={() => decide(l, true)}>Approve</Button>
                    <Button size="sm" variant="outline" disabled={busy === l.id} onClick={() => decide(l, false)}>Decline</Button>
                  </div>
                )}
              </div>
              {l.receiptUrl && (
                <a href={l.receiptUrl} target="_blank" rel="noreferrer" className="relative block size-28 overflow-hidden rounded-xl border border-border" aria-label="Open the receipt">
                  <StorageImage src={l.receiptUrl} alt="Receipt" sizes="112px" />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
