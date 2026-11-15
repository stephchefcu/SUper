"use client";

// All notifications, in tabs (all, unread, events, clubs, people), with what can be done right there:
// accept or decline a contact request, open the thing, mark read or unread. The bell shows the latest;
// this page keeps the rest (they expire after 90 days, 30 once read).
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { collection, doc, limit, onSnapshot, orderBy, query, updateDoc, where, writeBatch } from "firebase/firestore";
import { toast } from "sonner";
import { Bell, CalendarDays, Check, Settings, Users, UsersRound } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { PageHeader } from "@/components/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { RowsSkeleton } from "@/components/skeletons";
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
  if (/^(Event|Waitlist|RateEvent|CoHost)/.test(type)) return "events";
  if (/^(Application|Join|Role|Project|Official|Budget)/.test(type)) return "clubs";
  if (/^(Contact|Mention|Comment|Collab|Follow)/.test(type)) return "people";
  return "other";
}
const ICON = { events: CalendarDays, clubs: UsersRound, people: Users, other: Bell };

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

  // Notifications can be marked read, not unread again (Firestore rules).
  const setRead = (n: Note) => updateDoc(doc(db, "notifications", n.id), { isRead: true }).catch(() => {});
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
    <div className="mx-auto max-w-3xl space-y-6">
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
        <div className="rounded-2xl border border-dashed border-border p-10 text-center">
          <p className="font-semibold">{tab === "unread" ? t("notificationsPage.allRead") : t("notifications.empty")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("notifications.emptyHint")}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {list.map((n) => {
            const group = noteGroup(String(n.type || ""));
            const Icon = ICON[group];
            const created: Date | null = n.createdAt?.toDate?.() ?? null;
            return (
              <li key={n.id} className={`flex gap-3 px-4 py-3.5 ${n.isRead ? "" : "bg-primary/[0.04]"}`}>
                <span className="relative mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                  <Icon className="size-4" />
                  {!n.isRead && <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-card bg-primary" aria-label={t("notificationsPage.unread")} />}
                </span>
                <div className="min-w-0 flex-1 space-y-2">
                  <button type="button" onClick={() => open(n)} className="block text-left">
                    <span className={`block text-sm ${n.isRead ? "text-foreground/80" : "font-semibold"}`}>{notificationText(n)}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{created ? timeAgo(created) : t("time.justNow")}</span>
                  </button>
                  <div className="flex flex-wrap gap-2">
                    {n.type === "ContactRequest" && !answered[n.id] && (
                      <>
                        <Button size="sm" loading={busy === n.id} onClick={() => answerContact(n, true)}>{t("notificationsPage.accept")}</Button>
                        <Button size="sm" variant="outline" disabled={busy === n.id} onClick={() => answerContact(n, false)}>{t("notificationsPage.decline")}</Button>
                      </>
                    )}
                    {answered[n.id] && <span className="text-sm font-semibold text-muted-foreground">{t(`notificationsPage.${answered[n.id]}`)}</span>}
                    {n.linkUrl && n.type !== "ContactRequest" && (
                      <Button size="sm" variant="outline" onClick={() => open(n)}>{t(n.type === "JoinRequest" || n.type === "RoleApplication" ? "notificationsPage.review" : "notificationsPage.open")}</Button>
                    )}
                    {!n.isRead && (
                      <Button size="sm" variant="ghost" onClick={() => setRead(n)} className="text-muted-foreground">{t("notificationsPage.markRead")}</Button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {notes && notes.length >= max && (
        <div className="text-center"><Button variant="outline" onClick={() => setMax((m) => m + 100)}>{t("notificationsPage.more")}</Button></div>
      )}
    </div>
  );
}
