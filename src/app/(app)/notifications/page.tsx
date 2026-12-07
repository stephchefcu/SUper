"use client";

// All notifications, in tabs (all, unread, events, clubs, people), grouped by day (today, this week,
// earlier). Each row says what it's about with its icon (ruby while unread), opens its page when
// tapped, and keeps the few actions that belong right there: accept or decline a contact request,
// mark read or unread. The bell shows the latest; this page keeps the rest (they expire after 90
// days, 30 once read).
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { collection, doc, limit, onSnapshot, orderBy, query, updateDoc, where, writeBatch } from "firebase/firestore";
import { toast } from "sonner";
import { Bell, CalendarDays, Check, CheckCircle2, Circle, CircleDot, Clock, FileText, MessageCircle, MessageSquare, Pencil, Settings, Star, UserPlus, Users, UsersRound, XCircle, type LucideIcon } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { PageHeader } from "@/components/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { RowsSkeleton } from "@/components/skeletons";
import { EmptyState } from "@/components/empty-state";
import { notificationText } from "@/lib/server-text";
import { peopleApi } from "@/lib/people";
import { errorText } from "@/lib/errors";
import { timeAgo } from "@/lib/time";
import { t } from "@/i18n/translate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface Note { id: string; [key: string]: any }
const TABS = ["all", "unread", "events", "clubs", "people"] as const;
type Tab = (typeof TABS)[number];

/** Which tab a notification type belongs to. */
function noteGroup(type: string): "events" | "clubs" | "people" | "other" {
  if (/^(Event|Waitlist|RateEvent|CoHost|NewClubEvent|Team)/.test(type)) return "events";
  if (/^(Application|Join|Role|Project|Official|Budget)/.test(type)) return "clubs";
  if (/^(Contact|Mention|Comment|Collab|Follow)/.test(type)) return "people";
  return "other";
}
const GROUP_ICON = { events: CalendarDays, clubs: UsersRound, people: Users, other: Bell };

/** An icon for what happened, so rows can be told apart at a glance (falls back to the group's). */
function noteIcon(type: string): LucideIcon {
  if (/Cancel|Rejected|Declined/.test(type)) return XCircle;
  if (/Approved|Accepted|Promoted|Live/.test(type)) return CheckCircle2;
  if (/Reminder/.test(type)) return Clock;
  if (/Mention|Comment/.test(type)) return MessageCircle;
  if (/Feedback/.test(type)) return MessageSquare;
  if (/^(Contact|Follow)/.test(type)) return UserPlus;
  if (/Rate/.test(type)) return Star;
  if (/Report/.test(type)) return FileText;
  if (/edit$/i.test(type)) return Pencil;
  return GROUP_ICON[noteGroup(type)];
}

const DAY = 24 * 60 * 60 * 1000;
/** Today, this week (the last 7 days) or earlier. */
function dayGroup(date: Date | null): "today" | "thisWeek" | "earlier" {
  if (!date) return "today";
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  if (date >= startOfToday) return "today";
  return date.getTime() >= startOfToday.getTime() - 6 * DAY ? "thisWeek" : "earlier";
}

export default function NotificationsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [max, setMax] = useState(100);
  const [tab, setTab] = useState<Tab>("all");
  const [busy, setBusy] = useState("");
  const [answered, setAnswered] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!user) return;
    return onSnapshot(query(collection(db, "notifications"), where("receiverId", "==", user.uid), orderBy("createdAt", "desc"), limit(max)),
      (snap) => setNotes(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), () => setNotes([]));
  }, [user, max]);

  const list = useMemo(() => (notes || []).filter((n) =>
    tab === "all" ? true : tab === "unread" ? !n.isRead : noteGroup(String(n.type || "")) === tab), [notes, tab]);
  const unread = (notes || []).filter((n) => !n.isRead).length;

  const setRead = (n: Note, isRead = true) => updateDoc(doc(db, "notifications", n.id), { isRead }).catch(() => {});
  const open = async (n: Note) => {
    if (!n.isRead) await setRead(n);
    if (n.linkUrl) router.push(n.linkUrl);
  };
  const markAll = async () => {
    const batch = writeBatch(db);
    (notes || []).filter((n) => !n.isRead).slice(0, 400).forEach((n) => batch.update(doc(db, "notifications", n.id), { isRead: true }));
    await batch.commit().catch(() => {});
  };
  const answerContact = async (n: Note, accept: boolean) => {
    setBusy(n.id);
    try {
      await peopleApi.respond({ from: n.senderId, accept });
      setAnswered((a) => ({ ...a, [n.id]: accept ? "accepted" : "declined" }));
      await setRead(n);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title={t("notifications.title")} description={t("notificationsPage.intro")}
        actions={<Link href="/settings#notifications" className={buttonVariants({ variant: "outline", size: "sm" })}><Settings data-icon="inline-start" /> {t("notificationsPage.settings")}</Link>} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 overflow-x-auto rounded-xl bg-secondary p-1 no-scrollbar" role="tablist">
          {TABS.map((x) => (
            <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors ${tab === x ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
              {t(`notificationsPage.tabs.${x}`)}{x === "unread" && unread > 0 ? ` ${unread}` : ""}
            </button>
          ))}
        </div>
        {unread > 0 && <Button variant="ghost" size="sm" onClick={markAll}><Check data-icon="inline-start" /> {t("notifications.markAllRead")}</Button>}
      </div>

      {notes === null ? <RowsSkeleton count={6} /> : list.length === 0 ? (
        <EmptyState icon={tab === "unread" ? Check : Bell} title={tab === "unread" ? t("notificationsPage.allRead") : t("notifications.empty")} description={t("notifications.emptyHint")} />
      ) : (
        <div className="space-y-6">
          {(["today", "thisWeek", "earlier"] as const).map((day) => {
            const rows = list.filter((n) => dayGroup(n.createdAt?.toDate?.() ?? null) === day);
            if (!rows.length) return null;
            return (
              <section key={day}>
                <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{t(`notificationsPage.${day}`)}</h2>
                <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                  {rows.map((n) => {
                    const type = String(n.type || "");
                    const Icon = noteIcon(type);
                    const created: Date | null = n.createdAt?.toDate?.() ?? null;
                    const contactAsk = type === "ContactRequest" && !answered[n.id];
                    return (
                      <li key={n.id} className="group relative flex gap-3 px-4 py-3.5 transition-colors hover:bg-muted/60">
                        <span className={`mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full ${n.isRead ? "bg-secondary text-muted-foreground" : "bg-primary/10 text-primary"}`}>
                          <Icon className="size-[18px]" />
                        </span>
                        <div className="min-w-0 flex-1 space-y-2">
                          {/* The text opens the notification; its link stretches over the whole row */}
                          <button type="button" onClick={() => open(n)} className="block text-left after:absolute after:inset-0">
                            <span className={`block text-sm ${n.isRead ? "text-foreground/75" : "font-semibold"}`}>{notificationText(n)}</span>
                            <span className={`mt-0.5 block text-xs ${n.isRead ? "text-muted-foreground" : "font-semibold text-primary"}`}>{created ? timeAgo(created) : t("time.justNow")}</span>
                          </button>
                          {(contactAsk || answered[n.id]) && (
                            <div className="relative flex flex-wrap gap-2">
                              {contactAsk ? (
                                <>
                                  <Button size="sm" loading={busy === n.id} onClick={() => answerContact(n, true)}>{t("notificationsPage.accept")}</Button>
                                  <Button size="sm" variant="outline" disabled={busy === n.id} onClick={() => answerContact(n, false)}>{t("notificationsPage.decline")}</Button>
                                </>
                              ) : (
                                <span className="text-sm font-semibold text-muted-foreground">{t(`notificationsPage.${answered[n.id]}`)}</span>
                              )}
                            </div>
                          )}
                        </div>
                        {/* Read / unread: the dot itself (shown on hover on laptops, always on phones) */}
                        <Button type="button" variant="ghost" size="icon-sm" onClick={() => setRead(n, !n.isRead)}
                          aria-label={n.isRead ? t("notificationsPage.markUnread") : t("notificationsPage.markRead")}
                          title={n.isRead ? t("notificationsPage.markUnread") : t("notificationsPage.markRead")}
                          className={`relative shrink-0 self-center ${n.isRead ? "text-muted-foreground md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100" : "text-primary"}`}>
                          {n.isRead ? <Circle className="size-3.5" /> : <CircleDot className="size-3.5 fill-primary/20" />}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {notes && notes.length >= max && (
        <div className="text-center"><Button variant="outline" onClick={() => setMax((m) => m + 100)}>{t("notificationsPage.more")}</Button></div>
      )}
    </div>
  );
}
