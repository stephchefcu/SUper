"use client";

import { TITLE_CLASS } from "@/components/page-header";
import { DateBlock, eventPlace, eventStart, formatTime } from "@/components/event-card";
import { ProjectLogo } from "@/components/project-tile";
import { ChevronRight, Clock, MapPin, MessageSquare, Video } from "lucide-react";
import { SectionTitle } from "@/components/section-title";
import { ProfileCompletionCard } from "@/components/profile-completion";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { useState, useEffect } from "react";
import { collection, collectionGroup, doc, getDoc, getDocs, limit, orderBy, query, Timestamp, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { QRCodeSVG } from "qrcode.react";
import { GAMES, type LeaderboardEntry } from "@/lib/games";
import { formatGameScore } from "@/lib/game-text";
import { useTranslations } from "next-intl";
import { intlLocale } from "@/i18n/translate";
import { topicColor, useTopics, type Topic } from "@/lib/topics";
import { TelegramPrompt } from "@/components/telegram-connect";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = { id: string; [key: string]: any };
type Ticket = { event: Doc; status: string; ticketId?: string };

const WEEK = 7 * 24 * 60 * 60 * 1000;

// What's yours first: your next ticket, events for you, what's being discussed, your projects.
export default function DashboardPage() {
  const { user } = useAuth();
  const t = useTranslations("dashboard");
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [upcoming, setUpcoming] = useState<Doc[] | null>(null);
  const [projects, setProjects] = useState<Doc[] | null>(null);
  // The hottest SUgram threads, so the page has something to read even with no tickets or projects.
  const [threads, setThreads] = useState<Doc[] | null>(null);
  const topics = useTopics();
  const [gameRank, setGameRank] = useState<number | null>(null);
  // Ended events you host whose report isn't written yet (reportStatus "Due"): a reminder that stays.
  const [reportsDue, setReportsDue] = useState<Doc[]>([]);

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    const now = Date.now();
    const live = (e: Doc) => e.status !== "Cancelled" && (e.endDateTime?.toMillis?.() ?? 0) >= now;

    (async () => {
      const visibleThreads = [where("isDeleted", "==", false), where("isQuarantined", "==", false), where("postType", "==", "SUgram")];
      const [attendees, events, memberships, hot, recent] = await Promise.all([
        getDocs(query(collectionGroup(db, "attendees"), where("userId", "==", uid))).catch(() => null),
        getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"),
          where("startDateTime", ">=", Timestamp.now()), orderBy("startDateTime", "asc"), limit(12))).catch(() => null),
        getDocs(query(collectionGroup(db, "members"), where("userId", "==", uid))).catch(() => null),
        // Hot ranks only the last week's threads (trendingScore); newest ones fill in when there are few.
        getDocs(query(collection(db, "posts"), ...visibleThreads, orderBy("trendingScore", "desc"), orderBy("createdAt", "desc"), limit(3))).catch(() => null),
        getDocs(query(collection(db, "posts"), ...visibleThreads, orderBy("createdAt", "desc"), limit(3))).catch(() => null),
      ]);

      // Your tickets: the events behind them, upcoming only, soonest first.
      const mine = (attendees?.docs || []).slice(0, 20).map((a) => ({ eventId: a.ref.parent.parent?.id, status: String(a.data().status || ""), ticketId: a.data().ticketId as string | undefined }));
      const ticketEvents = await Promise.all(mine.map((t) => (t.eventId ? getDoc(doc(db, "events", t.eventId)).catch(() => null) : null)));
      const found: Ticket[] = [];
      ticketEvents.forEach((snap, i) => {
        if (snap?.exists()) found.push({ event: { id: snap.id, ...snap.data() }, status: mine[i].status, ticketId: mine[i].ticketId });
      });
      const myTickets = found.filter((t) => live(t.event))
        .sort((a, b) => (eventStart(a.event)?.getTime() ?? 0) - (eventStart(b.event)?.getTime() ?? 0));

      const projectDocs = await Promise.all((memberships?.docs || []).map(async (m) => {
        const p = await getDoc(doc(db, "projects", m.data().projectId || m.ref.parent.parent!.id)).catch(() => null);
        const pd = p?.data();
        return pd && !pd.archivedAt ? { id: p!.id, ...pd, role: m.data().role, roleTitle: m.data().roleTitle } : null;
      }));

      if (cancelled) return;
      const ticketIds = new Set(myTickets.map((t) => t.event.id));
      setTickets(myTickets);
      setUpcoming((events?.docs || []).map((d) => ({ id: d.id, ...d.data() })).filter((e) => live(e) && !ticketIds.has(e.id)).slice(0, 4));
      setProjects(projectDocs.filter(Boolean) as Doc[]);
      const seen = new Set<string>();
      setThreads([...(hot?.docs || []), ...(recent?.docs || [])]
        .filter((d) => !seen.has(d.id) && seen.add(d.id)).slice(0, 3).map((d) => ({ id: d.id, ...d.data() })));
    })();
    return () => { cancelled = true; };
  }, [uid]);

  // Your best game: the first one you have a score in, and your place on its leaderboard.
  const scores: Record<string, number> = user?.userData?.gameScores || {};
  const bestGame = GAMES.find((g) => scores[g.id]);
  useEffect(() => {
    if (!bestGame || !uid) return;
    getDoc(doc(db, "leaderboardCache", bestGame.id)).then((snap) => {
      const rows: LeaderboardEntry[] = snap.data()?.topPlayers || [];
      const i = rows.findIndex((r) => r.userId === uid);
      setGameRank(i >= 0 ? i + 1 : null);
    }).catch(() => setGameRank(null));
  }, [bestGame, uid]);

  const firstName = user?.displayName?.split(" ")[0] || user?.username || "";
  const hour = new Date().getHours();
  const greetingKey = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  const thisWeek = (tickets || []).filter((t) => (eventStart(t.event)?.getTime() ?? Infinity) < Date.now() + WEEK).length;
  const today = new Date().toLocaleDateString(intlLocale(), { weekday: "long", day: "numeric", month: "long" });
  const next = (tickets || []).find((t) => t.status !== "Waitlisted");
  const ledIds = new Set((projects || []).filter((p) => p.role === "Leader").map((p) => p.id));
  const ledKey = [...ledIds].sort().join(",");
  useEffect(() => {
    if (!ledKey) { setReportsDue([]); return; }
    getDocs(query(collection(db, "events"), where("projectId", "in", ledKey.split(",").slice(0, 30)), where("approvalStatus", "==", "Approved"),
      where("reportStatus", "==", "Due"), limit(10)))
      .then((snap) => setReportsDue(snap.docs.map((d) => ({ id: d.id, ...d.data() }))))
      .catch(console.error);
  }, [ledKey]);
  const completion: number = user?.userData?.profileCompletion ?? 0;

  return (
    <div className="mx-auto max-w-6xl space-y-10">
      <div>
        <h1 className={`text-[28px] leading-tight md:text-4xl ${TITLE_CLASS}`}>
          {t.rich(`greeting.${greetingKey}`, { name: firstName || t("there"), highlight: (chunks) => <span className="text-primary">{chunks}</span> })}
        </h1>
        <p className="mt-1.5 text-muted-foreground">
          {today}{thisWeek > 0 && ` · ${t("eventsThisWeek", { count: thisWeek })}`}
        </p>
      </div>

      {/* New here (no projects, profile mostly empty): the first-day setup, one tap away */}
      {projects !== null && projects.length === 0 && completion < 60 && (
        <Link href="/welcome" className="group flex flex-col gap-3 rounded-3xl bg-primary p-5 text-primary-foreground shadow-lg shadow-primary/20 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div>
            <p className="font-brand text-lg font-bold tracking-tight">{t("newHereTitle")}</p>
            <p className="mt-1 text-sm text-white/85">{t("newHereBody")}</p>
          </div>
          <span className="inline-flex h-10 shrink-0 items-center self-start rounded-xl bg-white px-4 text-sm font-semibold text-primary transition-transform group-hover:translate-x-0.5 sm:self-auto">{t("start")}</span>
        </Link>
      )}

      {reportsDue.length > 0 && (
        <div className="space-y-2">
          {reportsDue.map((e) => <ReportDueBanner key={e.id} event={e} />)}
        </div>
      )}

      <TelegramPrompt />

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-12">
        <div className="min-w-0 space-y-10">
          <section>
            <SectionTitle title={t("nextEvent")} href="/events?tab=tickets" link={t("myTickets")} />
            {tickets === null ? (
              <div className="h-36 animate-pulse rounded-3xl bg-secondary" />
            ) : next ? (
              <NextTicket ticket={next} />
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("noTicketsHint")}{" "}
                <Link href="/events" className="font-semibold text-primary hover:underline">{t("browseEvents")}</Link>
              </p>
            )}
          </section>

          <section>
            <SectionTitle title={t("comingUp")} href="/events" link={t("allEvents")} />
            {upcoming === null ? (
              <RowsSkeleton />
            ) : upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noUpcoming")}</p>
            ) : (
              <div className="divide-y divide-border">
                {upcoming.map((e) => <EventRow key={e.id} event={e} hosting={ledIds.has(e.projectId)} />)}
              </div>
            )}
          </section>

          <section>
            <SectionTitle title={t("sugramNow")} href="/sugram" link={t("openSugram")} />
            {threads === null ? (
              <RowsSkeleton />
            ) : threads.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("sugramEmpty")}{" "}
                <Link href="/sugram" className="font-semibold text-primary hover:underline">{t("openSugram")}</Link>
              </p>
            ) : (
              <div className="divide-y divide-border">
                {threads.map((th) => <ThreadRow key={th.id} thread={th} topic={topics?.find((tp) => tp.id === th.topicId)} />)}
              </div>
            )}
          </section>
        </div>

        <aside className="min-w-0 space-y-10">
          <section>
            <SectionTitle title={t("yourProjects")} />
            {projects === null ? (
              <RowsSkeleton count={2} />
            ) : projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noProjects")}</p>
            ) : (
              <div className="space-y-1">
                {projects.map((p) => (
                  <Link key={p.id} href={`/projects/${p.id}`} className="group -mx-2 flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-muted">
                    <ProjectLogo project={p} size={40} />
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate font-semibold">{p.name}</span>
                      <span className="block truncate text-sm text-muted-foreground">
                        {p.role === "Leader" ? t("leader") : p.roleTitle || t("member")}{p.approvalStatus !== "Approved" ? ` · ${p.approvalStatus === "Pending" ? t("inReview") : p.approvalStatus}` : ""}
                      </span>
                    </span>
                  </Link>
                ))}
              </div>
            )}
            <Link href="/projects" className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">{t("findProjects")}</Link>
          </section>

          <ProfileCompletionCard score={completion} href="/profile" />

          <section>
            <SectionTitle title={t("games")} href="/minigames" link={t("play")} />
            {bestGame ? (
              <Link href={`/minigames/${bestGame.id}`} className="group flex items-center gap-3.5">
                <span className="flex size-12 shrink-0 items-center justify-center rounded-xl font-brand text-[11px] font-bold tracking-tight text-white" style={{ background: bestGame.color }}>
                  {bestGame.word}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-muted-foreground">{t("yourBest", { game: bestGame.name })}</span>
                  <span className="block font-brand text-2xl leading-tight font-bold tracking-tight">{formatGameScore(bestGame.id, scores[bestGame.id])}</span>
                </span>
                {gameRank && <span className="rounded-full bg-primary px-2.5 py-1 text-xs font-bold text-primary-foreground">#{gameRank}</span>}
              </Link>
            ) : (
              <p className="text-sm text-muted-foreground">{t("gamesHint")}</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

// The ticket for your next event: ruby, with the real QR code on its stub.
function NextTicket({ ticket }: { ticket: Ticket }) {
  const t = useTranslations("dashboard");
  const e = ticket.event;
  const start = eventStart(e);
  const end = e.endDateTime?.toDate?.() as Date | undefined;
  const virtual = e.locationType === "Virtual";
  return (
    <Link href={`/events/${e.id}`} className="group flex flex-col overflow-hidden rounded-3xl bg-primary text-primary-foreground shadow-lg shadow-primary/25 transition-transform hover:-translate-y-0.5 sm:flex-row">
      <div className="flex min-w-0 flex-1 items-start gap-4 p-5 sm:items-center sm:p-6">
        <div className="w-16 shrink-0 rounded-xl bg-white/12 py-2.5 text-center leading-none">
          <span className="block text-[10px] font-bold tracking-wider text-white/75 uppercase">{start?.toLocaleDateString(intlLocale(), { month: "short" })}</span>
          <span className="my-1 block font-brand text-2xl font-bold tracking-tight">{start?.getDate()}</span>
          <span className="block text-[10px] font-bold tracking-wider text-white/75 uppercase">{start?.toLocaleDateString(intlLocale(), { weekday: "short" })}</span>
        </div>
        <div className="min-w-0">
          {e.category && <span className="inline-block max-w-full truncate rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold">{e.category}</span>}
          <h3 className="mt-2 font-brand text-xl leading-tight font-bold tracking-tight sm:text-2xl">{e.title}</h3>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-white/80">
            {start && <span className="inline-flex items-center gap-1.5"><Clock className="size-3.5" />{formatTime(start)}{end ? ` – ${formatTime(end)}` : ""}</span>}
            <span className="inline-flex min-w-0 items-center gap-1.5">{virtual ? <Video className="size-3.5" /> : <MapPin className="size-3.5" />}<span className="truncate">{eventPlace(e)}</span></span>
          </p>
        </div>
      </div>
      {/* The stub, torn off along the dashed line */}
      <div className="relative flex shrink-0 items-center gap-3 border-t-2 border-dashed border-white/35 px-5 py-4 sm:w-40 sm:flex-col sm:justify-center sm:border-t-0 sm:border-l-2 sm:py-5">
        {ticket.ticketId && (
          <span className="rounded-lg bg-white p-1.5">
            <QRCodeSVG value={ticket.ticketId} size={68} level="M" bgColor="#FFFFFF" fgColor="#000000" />
          </span>
        )}
        <span className="text-sm font-semibold">{ticket.status === "CheckedIn" ? t("checkedIn") : t("showTicket")}</span>
      </div>
    </Link>
  );
}

function EventRow({ event, hosting }: { event: Doc; hosting: boolean }) {
  const t = useTranslations("dashboard");
  const start = eventStart(event);
  const going = event.registeredCount || 0;
  return (
    <Link href={`/events/${event.id}`} className="group flex items-center gap-4 py-3.5 first:pt-0">
      <DateBlock date={start} highlight={hosting} />
      <div className="min-w-0 flex-1">
        <h3 className="truncate font-semibold transition-colors group-hover:text-primary">{event.title}</h3>
        <p className="truncate text-sm text-muted-foreground">
          {[event.organizerName, start ? formatTime(start) : null, eventPlace(event)].filter(Boolean).join(" · ")}
        </p>
      </div>
      {hosting ? (
        <span className="hidden shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary sm:inline">{t("hosting")}</span>
      ) : going > 0 ? (
        <span className="hidden shrink-0 text-sm text-muted-foreground sm:inline">{t("going", { count: going })}</span>
      ) : null}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

function RowsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }, (_, i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-secondary" />)}
    </div>
  );
}

// A SUgram thread: its topic, title (or the start of its text) and replies.
function ThreadRow({ thread, topic }: { thread: Doc; topic?: Topic }) {
  const ts = useTranslations("sugram");
  const replies = thread.commentCount || 0;
  return (
    <Link href={`/sugram/thread/${thread.id}`} className="group block py-3.5 first:pt-0">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        <span className="size-2 rounded-full" style={{ background: topicColor(topic) }} />
        {topic?.name || thread.topicName || "General"}
      </p>
      <h3 className="mt-1 line-clamp-2 font-semibold leading-snug transition-colors group-hover:text-primary">{thread.title || thread.content}</h3>
      <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-muted-foreground">
        <MessageSquare className="size-3.5" /> {replies ? ts("replies", { count: replies }) : ts("noReplies")}
      </p>
    </Link>
  );
}

// No close button on purpose: it stays until the organizers share their report (it's optional, but
// the reminder is how reports actually get written). Ruby, like the "New here" band.
function ReportDueBanner({ event }: { event: Doc }) {
  const t = useTranslations("dashboard");
  return (
    <Link href={`/events/${event.id}/report`} className="group flex flex-col gap-3 rounded-3xl bg-primary p-5 text-primary-foreground shadow-lg shadow-primary/20 sm:flex-row sm:items-center sm:justify-between sm:p-6">
      <div className="min-w-0">
        <p className="font-brand text-lg font-bold tracking-tight">{t("reportDueTitle", { title: event.title })}</p>
        <p className="mt-1 text-sm text-white/85">{t("reportDueBody")}</p>
      </div>
      <span className="inline-flex h-10 shrink-0 items-center self-start rounded-xl bg-white px-4 text-sm font-semibold text-primary transition-transform group-hover:translate-x-0.5 sm:self-auto">{t("writeReport")}</span>
    </Link>
  );
}
