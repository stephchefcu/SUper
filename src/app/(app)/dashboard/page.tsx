"use client";

import { TITLE_CLASS } from "@/components/page-header";
import { DateBlock, eventPlace, eventStart, formatTime } from "@/components/event-card";
import { ProjectLogo } from "@/components/project-tile";
import { CalendarDays, ChevronRight, Clock, MapPin, Ticket, Video } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { SectionTitle } from "@/components/section-title";
import { ProfileCompletionCard, profileMissing } from "@/components/profile-completion";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { Suspense, useState, useEffect } from "react";
import { collection, collectionGroup, doc, getDoc, getDocs, limit, orderBy, query, Timestamp, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { recentTickets } from "@/lib/events";
import { QRCodeSVG } from "qrcode.react";
import { useTranslations } from "next-intl";
import { GettingStarted, useGettingStarted } from "@/components/getting-started";
import { formatDate } from "@/i18n/dates";
import { useLoad } from "@/lib/use-load";
import { useNow } from "@/lib/use-now";
import { TelegramPrompt } from "@/components/telegram-connect";
import { HomeProfileCard, PeopleYouMayKnow } from "@/components/home-columns";
import { CommunityFeed } from "@/components/community/feed";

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
  // Ever registered for an event (any ticket, past too): the "Register for an event" step.
  const [everRegistered, setEverRegistered] = useState<boolean | null>(null);
  const gettingStarted = useGettingStarted(user?.userData || {}, everRegistered);
  // "At your branch": the next events at the student's branch.
  const myBranch: string = typeof user?.userData?.branch === "string" ? user.userData.branch : "";
  const branchEvents = useLoad(myBranch || null, () =>
    getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"), where("branch", "==", myBranch),
      where("startDateTime", ">=", Timestamp.now()), orderBy("startDateTime", "asc"), limit(4)))
      .then((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Doc).filter((e) => e.status !== "Cancelled"))
      .catch((): Doc[] => [])) ?? null;
  const now = useNow();

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    const now = Date.now();
    const live = (e: Doc) => e.status !== "Cancelled" && (e.endDateTime?.toMillis?.() ?? 0) >= now;

    (async () => {
      const [attendees, events, memberships] = await Promise.all([
        recentTickets(uid, 20).catch(() => null),
        getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"),
          where("startDateTime", ">=", Timestamp.now()), orderBy("startDateTime", "asc"), limit(12))).catch(() => null),
        getDocs(query(collectionGroup(db, "members"), where("userId", "==", uid))).catch(() => null),
      ]);

      // Your tickets: the events behind them, upcoming only, soonest first.
      const mine = (attendees?.docs || []).map((a) => ({ eventId: a.ref.parent.parent?.id, status: String(a.data().status || ""), ticketId: a.data().ticketId as string | undefined }));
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
      setEverRegistered((attendees?.docs.length || 0) > 0);
      setUpcoming((events?.docs || []).map((d) => ({ id: d.id, ...d.data() })).filter((e) => live(e) && !ticketIds.has(e.id)).slice(0, 4));
      setProjects(projectDocs.filter(Boolean) as Doc[]);
    })();
    return () => { cancelled = true; };
  }, [uid]);


  const firstName = user?.displayName?.split(" ")[0] || user?.username || "";
  const hour = new Date().getHours();
  const greetingKey = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  const thisWeek = (tickets || []).filter((t) => (eventStart(t.event)?.getTime() ?? Infinity) < now + WEEK).length;
  const today = formatDate(new Date(), { weekday: "long", day: "numeric", month: "long" });
  const next = (tickets || []).find((t) => t.status !== "Waitlisted");
  const ledIds = new Set((projects || []).filter((p) => p.role === "Leader").map((p) => p.id));
  const ledKey = [...ledIds].sort().join(",");
  // Ended events you host whose report isn't written yet (reportStatus "Due"): a reminder that stays.
  const reportsDue = useLoad(ledKey || null, () =>
    getDocs(query(collection(db, "events"), where("projectId", "in", ledKey.split(",").slice(0, 30)), where("approvalStatus", "==", "Approved"),
      where("reportStatus", "==", "Due"), limit(10)))
      .then((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Doc))) ?? [];
  const completion: number = user?.userData?.profileCompletion ?? 0;

  return (
    <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[240px_minmax(0,1fr)_300px] xl:gap-8">
      {/* Left (laptops): who you are, your clubs and your profile, as in the design */}
      <aside className="hidden min-w-0 space-y-6 xl:col-start-1 xl:row-span-2 xl:row-start-1 xl:block">
        {/* top-8 = the page's own top padding, so the card starts level with the greeting (a larger
            offset pushes it down before you've scrolled at all) */}
        <div className="sticky top-8 space-y-6">
          <HomeProfileCard userData={user?.userData || {}} name={user?.displayName || user?.username || ""} photo={user?.userData?.avatarUrl || user?.photoURL}
            clubs={projects ? projects.length : null} tickets={tickets ? tickets.length : null} />
          <div className="rounded-3xl border border-border bg-card p-5">
            <section>
              <SectionTitle title={t("yourProjects")} />
              {projects === null ? (
                <RowsSkeleton count={2} />
              ) : projects.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("noProjects")}</p>
              ) : (
                <div className="space-y-1">
                  {projects.map((p) => (
                    <Link key={p.id} href={`/clubs/${p.id}`} className="group -mx-2 flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-muted">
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
              <Link href="/clubs" className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">{t("findProjects")}</Link>
            </section>
          </div>
          <ProfileCompletionCard score={completion} missing={profileMissing(user)} />
        </div>
      </aside>

      <div className="min-w-0 space-y-10 lg:col-start-1 lg:row-start-1 xl:col-start-2">
        <div>
          <h1 className={`text-[28px] leading-tight md:text-4xl ${TITLE_CLASS}`}>
            {t.rich(`greeting.${greetingKey}`, { name: firstName || t("there"), highlight: (chunks) => <span className="text-primary">{chunks}</span> })}
          </h1>
          <p className="mt-1.5 text-muted-foreground">
            {today}{thisWeek > 0 && ` · ${t("eventsThisWeek", { count: thisWeek })}`}
          </p>
        </div>

        {/* New here: six first steps that tick themselves off, and the guide */}
        <GettingStarted state={gettingStarted} />

        {reportsDue.length > 0 && (
          <div className="space-y-2">
            {reportsDue.map((e) => <ReportDueBanner key={e.id} event={e} />)}
          </div>
        )}

        {/* The checklist has its own Telegram step: one ask at a time */}
        {everRegistered !== null && !gettingStarted.shown && <TelegramPrompt />}


      </div>

      {/* Right column. On phones it comes before the feed (which keeps loading), so your clubs and
          people you may know aren't buried under it; from lg it sits beside both. */}
      <aside className="min-w-0 space-y-10 lg:col-start-2 lg:row-span-2 lg:row-start-1 xl:col-start-3">
        <section className="@container">
          <SectionTitle title={t("nextEvent")} href="/events?tab=tickets" link={t("myTickets")} />
          {tickets === null ? (
            <div className="h-36 animate-pulse rounded-3xl bg-secondary" />
          ) : next ? (
            <NextTicket ticket={next} />
          ) : (
            <EmptyState compact icon={Ticket} title={t("noTicketTitle")} description={t("noTicketsHint")} action={{ label: t("browseEvents"), href: "/events" }} />
          )}
        </section>

        <section>
          <SectionTitle title={t("comingUp")} href="/events" link={t("allEvents")} />
          {upcoming === null ? (
            <RowsSkeleton />
          ) : upcoming.length === 0 ? (
            <EmptyState compact icon={CalendarDays} title={t("noUpcomingTitle")} description={t("noUpcoming")} action={{ label: t("seeClubs"), href: "/clubs" }} />
          ) : (
            <div className="divide-y divide-border">
              {upcoming.map((e) => <EventRow key={e.id} event={e} hosting={ledIds.has(e.projectId)} />)}
            </div>
          )}
        </section>

        {myBranch && branchEvents && (
          <section>
            <SectionTitle title={t("atBranch", { branch: myBranch })} href="/events" link={t("allEvents")} />
            {branchEvents.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("atBranchEmpty", { branch: myBranch })}</p>
            ) : (
              <div className="divide-y divide-border">
                {branchEvents.map((e) => <EventRow key={e.id} event={e} hosting={false} />)}
              </div>
            )}
          </section>
        )}
        <div className="xl:hidden">
          <section>
            <SectionTitle title={t("yourProjects")} />
            {projects === null ? (
              <RowsSkeleton count={2} />
            ) : projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noProjects")}</p>
            ) : (
              <div className="space-y-1">
                {projects.map((p) => (
                  <Link key={p.id} href={`/clubs/${p.id}`} className="group -mx-2 flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-muted">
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
            <Link href="/clubs" className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">{t("findProjects")}</Link>
          </section>
        </div>

        {/* Stays in view while the feed scrolls, so the column doesn't end in blank space */}
        <div className="space-y-10 lg:sticky lg:top-8">
          <PeopleYouMayKnow branch={myBranch} grade={typeof user?.userData?.grade === "string" ? user.userData.grade : ""}
            country={typeof user?.userData?.place?.country === "string" ? user.userData.place.country : ""}
            city={typeof user?.userData?.place?.city === "string" ? user.userData.place.city : ""} />
          <div className="xl:hidden"><ProfileCompletionCard score={completion} missing={profileMissing(user)} /></div>
        </div>
      </aside>

      {/* The community feed: posts from students and clubs (Looking for is on Network) */}
      <div className="min-w-0 lg:col-start-1 lg:row-start-2 xl:col-start-2">
        <Suspense fallback={null}><CommunityFeed variant="home" /></Suspense>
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
    <Link href={`/events/${e.id}`} className="group flex flex-col overflow-hidden rounded-3xl bg-primary text-primary-foreground shadow-lg shadow-primary/25 transition-transform hover:-translate-y-0.5 @sm:flex-row">
      <div className="flex min-w-0 flex-1 items-start gap-4 p-5 @sm:items-center @sm:p-6">
        <div className="w-16 shrink-0 rounded-xl bg-white/12 py-2.5 text-center leading-none">
          <span className="block text-[10px] font-bold tracking-wider text-white/85 uppercase">{start && formatDate(start, { month: "short" })}</span>
          <span className="my-1 block font-brand text-2xl font-bold tracking-tight">{start?.getDate()}</span>
          <span className="block text-[10px] font-bold tracking-wider text-white/85 uppercase">{start && formatDate(start, { weekday: "short" })}</span>
        </div>
        <div className="min-w-0">
          {e.category && <span className="inline-block max-w-full truncate rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold">{e.category}</span>}
          <h3 className="mt-2 font-brand text-xl leading-tight font-bold tracking-tight @sm:text-2xl">{e.title}</h3>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-white/80">
            {start && <span className="inline-flex items-center gap-1.5"><Clock className="size-3.5" />{formatTime(start)}{end ? ` – ${formatTime(end)}` : ""}</span>}
            <span className="inline-flex min-w-0 items-center gap-1.5">{virtual ? <Video className="size-3.5" /> : <MapPin className="size-3.5" />}<span className="truncate">{eventPlace(e)}</span></span>
          </p>
        </div>
      </div>
      {/* The stub, torn off along the dashed line */}
      <div className="relative flex shrink-0 items-center gap-3 border-t-2 border-dashed border-white/35 px-5 py-4 @sm:w-40 @sm:flex-col @sm:justify-center @sm:border-t-0 @sm:border-l-2 @sm:py-5">
        {ticket.ticketId && (
          <span className="rounded-lg bg-white p-1.5">
            <QRCodeSVG value={ticket.ticketId} size={68} level="M" bgColor="#FFFFFF" fgColor="#000000" title={t("ticketQr")} />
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
        {/* Under the title, not beside it: these rows sit in Home's narrow right column */}
        {hosting ? (
          <span className="mt-1 inline-block rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">{t("hosting")}</span>
        ) : going > 0 ? (
          <span className="mt-0.5 block text-xs text-muted-foreground">{t("going", { count: going })}</span>
        ) : null}
      </div>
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
      <span className="inline-flex h-10 shrink-0 items-center self-start rounded-xl bg-white px-4 text-sm font-semibold text-[#9B111E] transition-transform group-hover:translate-x-0.5 sm:self-auto">{t("writeReport")}</span>
    </Link>
  );
}
