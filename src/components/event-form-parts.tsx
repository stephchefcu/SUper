"use client";

// Pieces of the create-event wizard: the step bar, small list editors (perks, questions, FAQ), the
// live preview card, the "something else is on then" check and the share kit shown after publishing.
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { collection, getDocs, limit, query, Timestamp, where } from "firebase/firestore";
import { QRCodeCanvas } from "qrcode.react";
import { AlertTriangle, Check, ChevronDown, Copy, Download, Plus, Send, Trash2 } from "lucide-react";
import { db } from "@/lib/firebase";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StorageImage } from "@/components/storage-image";
import { CoverArt, formatTime } from "@/components/event-card";
import { intlLocale, t } from "@/i18n/translate";
import { formatUzs } from "@/lib/money";

export const WIZARD_STEPS = ["basics", "when", "details", "registration", "publish"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];
export type RegistrationChoice = "rsvp" | "team" | "dropin" | "apply";

export function StepBar({ step, onStep, canJump }: { step: number; onStep: (i: number) => void; canJump: (i: number) => boolean }) {
  return (
    <ol className="-mx-4 flex gap-1 overflow-x-auto px-4 no-scrollbar sm:mx-0 sm:px-0" aria-label={t("wizard.steps")}>
      {WIZARD_STEPS.map((s, i) => {
        const done = i < step;
        const on = i === step;
        return (
          <li key={s} className="min-w-0 flex-1">
            <button type="button" disabled={!canJump(i)} onClick={() => onStep(i)} aria-current={on ? "step" : undefined}
              className="group flex w-full min-w-28 flex-col gap-2 text-left disabled:cursor-default">
              <span className={`h-1.5 w-full rounded-full transition-colors ${on || done ? "bg-primary" : "bg-muted"}`} />
              <span className={`flex items-center gap-1.5 text-xs font-semibold ${on ? "text-heading" : "text-muted-foreground"} ${canJump(i) && !on ? "group-hover:text-foreground" : ""}`}>
                {done ? <Check className="size-3.5 text-primary" strokeWidth={3} /> : <span className="tabular-nums">{i + 1}.</span>}
                {t(`wizard.step.${s}`)}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Up to `max` one-line entries (perks, registration questions). */
export function ListEditor({ items, onChange, max, maxLength, placeholder, addLabel, label }: {
  items: string[]; onChange: (v: string[]) => void; max: number; maxLength: number; placeholder: string; addLabel: string; label: string;
}) {
  return (
    <div className="space-y-2">
      {items.map((v, i) => (
        <div key={i} className="flex gap-2">
          {/* eslint-disable-next-line jsx-a11y/no-autofocus -- focus the line just added */}
          <Input value={v} maxLength={maxLength} placeholder={placeholder} aria-label={`${label} ${i + 1}`} autoFocus={i === items.length - 1 && v === ""}
            onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))} />
          <Button type="button" variant="ghost" size="icon" aria-label={t("wizard.remove")} onClick={() => onChange(items.filter((_, j) => j !== i))}>
            <Trash2 />
          </Button>
        </div>
      ))}
      {items.length < max && (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...items, ""])}>
          <Plus data-icon="inline-start" /> {addLabel}
        </Button>
      )}
    </div>
  );
}

export function FaqEditor({ items, onChange }: { items: { q: string; a: string }[]; onChange: (v: { q: string; a: string }[]) => void }) {
  const set = (i: number, k: "q" | "a", v: string) => onChange(items.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <div className="space-y-3">
      {items.map((x, i) => (
        <div key={i} className="space-y-2 rounded-2xl border border-border p-3">
          <div className="flex gap-2">
            <Input value={x.q} maxLength={150} placeholder={t("wizard.faqQuestion")} aria-label={`${t("wizard.faqQuestion")} ${i + 1}`} onChange={(e) => set(i, "q", e.target.value)} />
            <Button type="button" variant="ghost" size="icon" aria-label={t("wizard.remove")} onClick={() => onChange(items.filter((_, j) => j !== i))}>
              <Trash2 />
            </Button>
          </div>
          <Textarea value={x.a} maxLength={500} rows={2} placeholder={t("wizard.faqAnswer")} aria-label={`${t("wizard.faqAnswer")} ${i + 1}`} onChange={(e) => set(i, "a", e.target.value)} />
        </div>
      ))}
      {items.length < 6 && (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...items, { q: "", a: "" }])}>
          <Plus data-icon="inline-start" /> {t("wizard.addFaq")}
        </Button>
      )}
    </div>
  );
}

export function ChipGroup<T extends string>({ label, options, value, onChange }: {
  label: string; options: { value: T; label: string }[]; value: T[]; onChange: (v: T[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
            className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}


export function whenLine(startMs: number | null, endMs: number | null) {
  if (!startMs) return t("wizard.previewNoDate");
  const s = new Date(startMs);
  const day = s.toLocaleDateString(intlLocale(), { weekday: "short", day: "numeric", month: "short" });
  return `${day} · ${formatTime(s)}${endMs ? `–${formatTime(new Date(endMs))}` : ""}`;
}

/** What students will see: the card on the events list, filled in as the organizer types. */
export function EventPreview({ title, category, coverImageUrl, startMs, endMs, place, clubName, registration, price, perks, weeks }: {
  title: string; category: string; coverImageUrl: string; startMs: number | null; endMs: number | null; place: string;
  clubName: string; registration: RegistrationChoice; price: number | null; perks: string[]; weeks: number;
}) {
  return (
    <div className="overflow-hidden rounded-3xl border border-border bg-card shadow-sm">
      <div className="relative aspect-video">
        {coverImageUrl ? <StorageImage src={coverImageUrl} alt="" sizes="360px" className="object-cover" /> : <CoverArt category={category} />}
      </div>
      <div className="space-y-2 p-4">
        <p className="text-xs font-semibold text-muted-foreground">{clubName || t("wizard.previewClub")}</p>
        <p className="font-brand text-xl leading-tight font-semibold text-heading">{title || t("wizard.previewTitle")}</p>
        <p className="text-sm">{whenLine(startMs, endMs)}{weeks > 1 ? ` · ${t("wizard.everyWeekN", { n: weeks })}` : ""}</p>
        <p className="text-sm text-muted-foreground">{place || t("events.locationTba")}</p>
        <div className="flex flex-wrap gap-1.5 pt-1">
          <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold">{t(`wizard.reg.${registration}.title`)}</span>
          <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold">{price ? formatUzs(price) : t("wizard.free")}</span>
          {perks.filter(Boolean).slice(0, 2).map((p) => <span key={p} className="rounded-full bg-gold-tint px-2.5 py-0.5 text-xs font-semibold text-gold-foreground dark:text-gold">{p}</span>)}
        </div>
      </div>
    </div>
  );
}

/** Other live events at the same time (and branch, when one is picked), so two clubs don't clash. */
export function useClashes(startMs: number | null, endMs: number | null, branch: string, selfId?: string) {
  const [clashes, setClashes] = useState<{ id: string; title: string; organizerName: string; branch?: string }[]>([]);
  useEffect(() => {
    if (!startMs || !endMs || endMs <= startMs) { setClashes([]); return; }
    const timer = setTimeout(() => {
      getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"),
        where("startDateTime", ">=", Timestamp.fromMillis(startMs - 12 * 3600_000)), where("startDateTime", "<", Timestamp.fromMillis(endMs)), limit(50)))
        .then((snap) => setClashes(snap.docs
          .filter((d) => d.id !== selfId && d.data().status !== "Cancelled")
          .filter((d) => (d.data().endDateTime?.toMillis?.() ?? 0) > startMs)
          .filter((d) => !branch || !d.data().branch || d.data().branch === branch)
          .map((d) => ({ id: d.id, title: d.data().title, organizerName: d.data().organizerName, branch: d.data().branch }))))
        .catch(() => setClashes([]));
    }, 500);
    return () => clearTimeout(timer);
  }, [startMs, endMs, branch, selfId]);
  return clashes;
}

export function ClashWarning({ clashes }: { clashes: { id: string; title: string; organizerName: string; branch?: string }[] }) {
  if (!clashes.length) return null;
  return (
    <div role="status" className="flex gap-3 rounded-2xl border border-gold/40 bg-gold-tint p-4 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-gold-foreground dark:text-gold" />
      <div className="space-y-1">
        <p className="font-semibold">{t("wizard.clashTitle")}</p>
        <ul className="space-y-0.5 text-muted-foreground">
          {clashes.slice(0, 3).map((c) => (
            <li key={c.id}>
              <Link href={`/events/${c.id}`} target="_blank" className="font-medium text-foreground hover:underline">{c.title}</Link>
              {" · "}{c.organizerName}{c.branch ? ` · ${c.branch}` : ""}
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">{t("wizard.clashHint")}</p>
      </div>
    </div>
  );
}

/** After publishing (and on the event page for organizers): link, poster QR and a ready Telegram post. */
export function ShareKit({ eventId, title, startMs, endMs, place, price }: {
  eventId: string; title: string; startMs: number | null; endMs: number | null; place: string; price: number | null;
}) {
  const [copied, setCopied] = useState<"" | "link" | "caption">("");
  const qrRef = useRef<HTMLDivElement>(null);
  const link = typeof window === "undefined" ? `/events/${eventId}` : `${window.location.origin}/events/${eventId}`;
  const caption = [
    `🎉 ${title}`,
    `🗓 ${whenLine(startMs, endMs)}`,
    `📍 ${place}`,
    price ? `💸 ${formatUzs(price)}` : `✅ ${t("wizard.free")}`,
    "",
    `${t("wizard.captionRegister")} ${link}`,
  ].join("\n");

  const copy = async (what: "link" | "caption") => {
    try {
      await navigator.clipboard.writeText(what === "link" ? link : caption);
      setCopied(what);
      setTimeout(() => setCopied(""), 2000);
    } catch { /* clipboard blocked: the text is on screen to copy by hand */ }
  };
  const downloadQr = () => {
    const canvas = qrRef.current?.querySelector("canvas");
    if (!canvas) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `${title.replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-").toLowerCase() || "event"}-qr.png`;
    a.click();
  };

  return (
    <div className="grid gap-6 sm:grid-cols-[auto_1fr]">
      <div className="flex flex-col items-center gap-3">
        <div ref={qrRef} className="rounded-2xl bg-white p-3">
          <QRCodeCanvas value={link} size={176} marginSize={1} aria-label={t("wizard.posterQr")} />
        </div>
        <Button type="button" variant="outline" size="sm" onClick={downloadQr}><Download data-icon="inline-start" /> {t("wizard.downloadQr")}</Button>
      </div>
      <div className="min-w-0 space-y-4">
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t("wizard.link")}</p>
          <div className="flex gap-2">
            <Input readOnly value={link} aria-label={t("wizard.link")} onFocus={(e) => e.target.select()} />
            <Button type="button" variant="outline" onClick={() => copy("link")}>
              {copied === "link" ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />} {copied === "link" ? t("wizard.copied") : t("wizard.copy")}
            </Button>
          </div>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-semibold">{t("wizard.telegramPost")}</p>
          <Textarea readOnly value={caption} rows={7} aria-label={t("wizard.telegramPost")} className="font-mono text-xs" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => copy("caption")}>
              {copied === "caption" ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />} {copied === "caption" ? t("wizard.copied") : t("wizard.copyPost")}
            </Button>
            <a className={buttonVariants({ variant: "outline", size: "sm" })} target="_blank" rel="noreferrer"
              href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(caption.split("\n").slice(0, -2).join("\n"))}`}>
              <Send data-icon="inline-start" /> {t("wizard.shareTelegram")}
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Options most events don't need, folded away so a first event takes a minute (open when already used). */
export function MoreOptions({ summary, used, children }: { summary: string; used: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(used);
  useEffect(() => { if (used) setOpen(true); }, [used]);
  return (
    <div className="rounded-2xl border border-border">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{t("wizard.moreOptions")}</span>
          <span className="block truncate text-xs text-muted-foreground">{summary}</span>
        </span>
        <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="space-y-6 border-t border-border p-4">{children}</div>}
    </div>
  );
}
