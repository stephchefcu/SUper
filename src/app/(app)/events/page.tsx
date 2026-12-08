"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Bookmark, CalendarDays, ChevronDown, Clock, MapPin, Plus, SlidersHorizontal, Ticket, Video } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Link from "next/link";
import { useState, useEffect, useMemo } from "react";
import { useNow } from "@/lib/use-now";
import { collection, query, orderBy, onSnapshot, limit, where, collectionGroup, getDocs, getDoc, doc, Timestamp } from "firebase/firestore";
import { getWaitlistPositions, recentTickets } from "@/lib/events";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { EmptyState } from "@/components/empty-state";
import { useRouter } from "next/navigation";
import { useSettings } from "@/lib/useSettings";
import { PageHeader } from "@/components/page-header";
import { CoverArt, EventCard, eventPlace, eventStart, formatTime } from "@/components/event-card";
import { StorageImage } from "@/components/storage-image";
import { CategoryFilter } from "@/components/category-filter";
import { toPlainText } from "@/components/rich-text";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { countryName, countryOptions } from "@/lib/countries";
import { citySuggestions, sameCity } from "@/lib/cities";
import { SearchSelect } from "@/components/search-select";
import { useTranslations } from "next-intl";
import { formatDate } from "@/i18n/dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface EventDoc { id: string; [key: string]: any }

const DAY = 24 * 60 * 60 * 1000;
const PLACE_KEY = "events_place"; // this browser's last location filter: { place, city }
const ONLINE = "online";

// Approved events that haven't ended yet, soonest first, without the cancelled ones.
function upcomingEvents(onData: (events: EventDoc[]) => void, filters: ReturnType<typeof where>[], max: number) {
  const q = query(collection(db, "events"), where("approvalStatus", "==", "Approved"), ...filters,
    where("endDateTime", ">=", Timestamp.now()), orderBy("endDateTime", "asc"), limit(max));
  return onSnapshot(q, (snapshot) => {
    onData(snapshot.docs.map(d => ({ id: d.id, ...d.data() })).filter((e: EventDoc) => e.status !== "Cancelled"));
  }, () => onData([]));
}

const byStart = (a: EventDoc, b: EventDoc) => (eventStart(a)?.getTime() ?? 0) - (eventStart(b)?.getTime() ?? 0);

export default function EventsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const t = useTranslations("eventsPage");
  const [events, setEvents] = useState<EventDoc[] | null>(null);
  // eventId -> attendee status (Registered / Waitlisted / CheckedIn)
  const [myEventIds, setMyEventIds] = useState<Map<string, string>>(new Map());
  const [waitlistPositions, setWaitlistPositions] = useState<Record<string, number>>({});
  // Your tickets decide which event is featured (never one you already have), so the list waits for
  // them: picking first and correcting later made the big ruby card jump to another event.
  const [ticketsKnown, setTicketsKnown] = useState(false);
  const [category, setCategory] = useState("");
  // "My branch": only events at the student's branch (and online ones stay out).
  const [branchOnly, setBranchOnly] = useState(false);
  // Quick filters, as in the design: this week, this weekend, free, drop-in.
  const [quick, setQuick] = useState<"" | "week" | "weekend" | "free" | "dropin">("");
  // Phones: the quick filters fold behind a "Filters" chip so events show sooner.
  const [moreFilters, setMoreFilters] = useState(false);
  const tPeople = useTranslations("people");
  // "My tickets" from the dashboard opens that tab (/events?tab=tickets); ?tab=saved opens Saved.
  // (App pages render only in the browser, after sign-in, so the address and storage can be read here.)
  const [tab, setTab] = useState(() => {
    const asked = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("tab");
    return asked === "tickets" || asked === "saved" ? asked : "all";
  });
  const { settings } = useSettings();
  // Location filter: "" everywhere, "online", or a country code (then optionally a city).
  // Online events show under every country too: anyone can join them.
  // The last place picked in this browser; before any, the student's own country (city: all cities).
  const myCountry: string = user?.userData?.country || "";
  const myCity: string = user?.userData?.city || "";
  const [savedPlace] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PLACE_KEY) || "null") as { place?: unknown; city?: unknown } | null;
      if (saved && typeof saved.place === "string") return { place: saved.place, city: typeof saved.city === "string" ? saved.city : "" };
    } catch { /* no saved filter */ }
    return null;
  });
  const [place, setPlace] = useState(() => savedPlace?.place ?? myCountry);
  const [city, setCity] = useState(() => savedPlace?.city ?? "");
  // Each feed remembers which place it is for, so switching place shows loading, not the old list.
  const [countryFeed, setCountryFeed] = useState<{ place: string; list: EventDoc[] } | null>(null);
  const [onlineFeed, setOnlineFeed] = useState<{ place: string; list: EventDoc[] } | null>(null);
  const countryEvents = countryFeed?.place === place ? countryFeed.list : null;
  const onlineEvents = onlineFeed?.place === place ? onlineFeed.list : null;
  const countries = useMemo(() => countryOptions(), []);
  const now = useNow();
  const choosePlace = (nextPlace: string, nextCity = "") => {
    setPlace(nextPlace);
    setCity(nextCity);
    try { localStorage.setItem(PLACE_KEY, JSON.stringify({ place: nextPlace, city: nextCity })); } catch { /* not saved */ }
  };

  useEffect(() => {
    if (!place) return;
    const unsubs = [upcomingEvents((list) => setOnlineFeed({ place, list }), [where("locationType", "==", "Virtual")], 50)];
    if (place !== ONLINE) unsubs.push(upcomingEvents((list) => setCountryFeed({ place, list }), [where("country", "==", place)], 100));
    return () => unsubs.forEach(u => u());
  }, [place]);

  // Saved events (♡ on an event page): newest first, read one by one (they may be past or far off).
  const [saved, setSaved] = useState<EventDoc[] | null>(null);
  useEffect(() => {
    if (!user?.uid) return;
    return onSnapshot(query(collection(db, "users", user.uid, "savedEvents"), orderBy("savedAt", "desc"), limit(50)), async (snap) => {
      const docs = await Promise.all(snap.docs.map((d) => getDoc(doc(db, "events", d.id)).catch(() => null)));
      setSaved(docs.filter((d) => d?.exists()).map((d) => ({ id: d!.id, ...d!.data() })));
    }, () => setSaved([]));
  }, [user?.uid]);

  // Every location: the "All events" list when no place is picked, and always the tickets tab.
  useEffect(() => upcomingEvents((data) => setEvents(data.sort(byStart)), [], 50), []);

  useEffect(() => {
    async function fetchMyTickets() {
      if (!user?.uid) return setTicketsKnown(true);
      // Only upcoming events are listed here, so the latest registrations are enough.
      const snap = await recentTickets(user.uid, 50).catch(() => null);
      const eventStatusMap = new Map<string, string>();
      snap?.docs.forEach(d => {
        const eventId = d.ref.parent.parent?.id;
        if (eventId) eventStatusMap.set(eventId, d.data().status);
      });
      setMyEventIds(eventStatusMap);
      setTicketsKnown(true);
      const waitlisted = [...eventStatusMap].filter(([, status]) => status === "Waitlisted").map(([id]) => id);
      setWaitlistPositions(await getWaitlistPositions(waitlisted).catch(() => ({})));
    }
    fetchMyTickets();
  }, [user]);

  // Only Leaders of an approved project can host (memberships are derived from /members).
  const handleCreateEventClick = async (e?: React.MouseEvent) => {
    e?.preventDefault();
    if (!user) return;
    const memberships = await getDocs(query(collectionGroup(db, "members"), where("userId", "==", user.uid)));
    const led = memberships.docs.filter(m => m.data().role === "Leader").map(m => m.data().projectId as string);
    const projects = await Promise.all(led.map(id => getDoc(doc(db, "projects", id))));
    if (projects.some(p => p.data()?.approvalStatus === "Approved")) {
      router.push("/events/create");
    } else {
      toast.info(t("mustLead"));
      router.push("/clubs");
    }
  };

  const myBranch: string = typeof user?.userData?.branch === "string" ? user.userData.branch : "";
  const quickMatch = (e: EventDoc) => {
    const s = eventStart(e);
    const ms = s?.getTime() ?? 0;
    if (quick === "week") return ms < now + 7 * DAY;
    if (quick === "weekend") return ms < now + 7 * DAY && !!s && (s.getDay() === 6 || s.getDay() === 0);
    if (quick === "free") return !e.price?.amount;
    if (quick === "dropin") return e.registrationType === "dropin";
    return true;
  };
  const ofCategory = (list: EventDoc[]) => list.filter(e => (!category || String(e.category || "").toLowerCase() === category.toLowerCase())
    && (!branchOnly || !myBranch || e.branch === myBranch) && quickMatch(e));
  // Events saved before events had a country can't be found by country, so they're shown under every
  // country (but not once a city is picked); online ones are already in onlineEvents.
  const unplaced = (events || []).filter(e => e.locationType !== "Virtual" && !e.country);
  const placed: EventDoc[] | null = !place ? events
    : place === ONLINE ? onlineEvents
    : countryEvents && onlineEvents && events
      ? [...new Map([...countryEvents.filter(e => !city || sameCity(e.city, city)), ...(city ? [] : unplaced), ...onlineEvents]
          .map(e => [e.id, e])).values()].sort(byStart) // each event once
      : null;
  const shown = !ticketsKnown ? null : tab === "tickets" ? events : placed;
  const filtered = ofCategory(placed || []);
  const tickets = ofCategory(events || []).filter(e => myEventIds.has(e.id));
  // The tab counts upcoming tickets (the list it opens), not every ticket the student ever had.
  const upcomingTickets = (events || []).filter(e => myEventIds.has(e.id)).length;
  // The picked country's main cities, the cities its events use, and a remembered one (so it stays selectable).
  const cities = place && place !== ONLINE ? citySuggestions(place, [...(countryEvents || []).map(e => e.city), city, place === myCountry ? myCity : ""]) : [];
  // The place picker, typeable: Everywhere, Online only, then every country by name.
  const placeLabel = (p: string) => (p === "" ? t("everywhere") : p === ONLINE ? t("onlineOnly") : countryName(p));
  const pickPlace = (label: string) =>
    choosePlace(label === "" || label === t("everywhere") ? "" : label === t("onlineOnly") ? ONLINE : countries.find(c => c.name === label)?.code || "");
  const placeName = place === ONLINE ? "" : city || (place ? countryName(place) : "");

  // The soonest event this week you don't have a ticket for leads the page.
  const featured = !category ? filtered.find(e => {
    const t = eventStart(e)?.getTime() ?? 0;
    return t >= now && t < now + 7 * DAY && !myEventIds.has(e.id);
  }) : undefined;
  const rest = filtered.filter(e => e.id !== featured?.id);
  const groups: ["thisWeek" | "nextWeek" | "later", EventDoc[]][] = [
    ["thisWeek", rest.filter(e => (eventStart(e)?.getTime() ?? 0) < now + 7 * DAY)],
    ["nextWeek", rest.filter(e => { const s = eventStart(e)?.getTime() ?? 0; return s >= now + 7 * DAY && s < now + 14 * DAY; })],
    ["later", rest.filter(e => (eventStart(e)?.getTime() ?? 0) >= now + 14 * DAY)],
  ];

  const card = (event: EventDoc) => (
    <EventCard key={event.id} event={event} ticketStatus={myEventIds.get(event.id)} waitlistPosition={waitlistPositions[event.id]} />
  );

  return (
    <div className="max-w-6xl space-y-8">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={<Button onClick={handleCreateEventClick}><Plus data-icon="inline-start" />{t("create")}</Button>}
      />

      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
            <TabsList className="w-full sm:w-auto">
              <TabsTrigger value="all">{t("allTab")}</TabsTrigger>
              <TabsTrigger value="tickets">{t("ticketsTab")}{upcomingTickets > 0 ? ` (${upcomingTickets})` : ""}</TabsTrigger>
              <TabsTrigger value="saved">{t("savedTab")}{saved?.length ? ` (${saved.length})` : ""}</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex items-center gap-2">
          {/* Where: one chip ("Uzbekistan · All cities") that opens the country and city pickers */}
          {tab === "all" && (
            <Popover>
              <PopoverTrigger render={
                <button type="button" aria-label={`${t("location")}: ${place === "" ? t("everywhere") : place === ONLINE ? t("onlineOnly") : `${countryName(place)} · ${city || t("allCities")}`}`}
                  className="inline-flex h-9 max-w-full items-center gap-1.5 self-start rounded-full border border-border px-3.5 text-sm font-medium transition-colors hover:border-foreground/30 sm:self-auto">
                  <MapPin className="size-4 shrink-0 text-primary" />
                  <span className="truncate">
                    {place === "" ? t("everywhere") : place === ONLINE ? t("onlineOnly") : `${countryName(place)} · ${city || t("allCities")}`}
                  </span>
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                </button>
              } />
              <PopoverContent align="end" className="w-72 space-y-3 p-3">
                <div className="space-y-1.5">
                  <label htmlFor="events-place" className="text-sm font-semibold">{t("location")}</label>
                  <SearchSelect id="events-place" value={place ? placeLabel(place) : ""} onChange={pickPlace} placeholder={t("everywhere")}
                    options={[t("everywhere"), t("onlineOnly"), ...countries.map(c => c.name)]}
                    searchText={name => countries.find(c => c.name === name)?.searchText || ""} />
                </div>
                {place && place !== ONLINE && (
                  <div className="space-y-1.5">
                    <label htmlFor="events-city" className="text-sm font-semibold">{t("city")}</label>
                    <SearchSelect id="events-city" value={city} onChange={(v) => choosePlace(place, v)} placeholder={t("allCities")} options={cities} />
                  </div>
                )}
              </PopoverContent>
            </Popover>
          )}
          <button type="button" aria-expanded={moreFilters} onClick={() => setMoreFilters((v) => !v)}
            className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors md:hidden ${moreFilters ? "border-foreground bg-foreground text-background" : "border-border hover:border-foreground/30"}`}>
            <SlidersHorizontal className="size-4" />
            {(branchOnly ? 1 : 0) + (quick ? 1 : 0) ? tPeople("filtersCount", { n: (branchOnly ? 1 : 0) + (quick ? 1 : 0) }) : tPeople("filters")}
          </button>
          </div>
        </div>
        <div className={`-mx-4 gap-2 overflow-x-auto px-4 no-scrollbar md:mx-0 md:flex md:flex-wrap md:px-0 ${moreFilters ? "flex" : "hidden"}`} role="group" aria-label={t("quickFilters")}>
          {myBranch && (
            <button type="button" aria-pressed={branchOnly} onClick={() => setBranchOnly((v) => !v)}
              className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors ${branchOnly ? "border-foreground bg-foreground text-background" : "border-border hover:bg-secondary"}`}>
              {t("myBranch", { branch: myBranch })}
            </button>
          )}
          {(["week", "weekend", "free", "dropin"] as const).map((q) => (
            <button key={q} type="button" aria-pressed={quick === q} onClick={() => setQuick((v) => (v === q ? "" : q))}
              className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors ${quick === q ? "border-foreground bg-foreground text-background" : "border-border hover:bg-secondary"}`}>
              {t(`quick.${q}`)}
            </button>
          ))}
        </div>
        <CategoryFilter categories={settings.projectCategories} value={category} onChange={setCategory} />
      </div>

      {shown === null ? (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map(i => <div key={i} className="aspect-[16/10] animate-pulse rounded-2xl bg-secondary" />)}
        </div>
      ) : tab === "saved" ? (
        !saved ? null : saved.length === 0 ? (
          <EmptyState icon={Bookmark} title={t("noSaved")} description={t("noSavedHint")} action={{ label: t("browseEvents"), onClick: () => setTab("all") }} />
        ) : (
          <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:gap-y-8 md:grid-cols-2 lg:grid-cols-3">{ofCategory(saved).map(card)}</div>
        )
      ) : tab === "tickets" ? (
        tickets.length === 0 ? (
          <EmptyState icon={Ticket} title={t("noTickets")} description={t("noTicketsHint")} action={{ label: t("browseEvents"), onClick: () => setTab("all") }} />
        ) : (
          <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:gap-y-8 md:grid-cols-2 lg:grid-cols-3">{tickets.map(card)}</div>
        )
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={place === ONLINE ? t("noneOnline", { category: category || "none" }) : placeName ? t("noneIn", { category: category || "none", place: placeName }) : t("none", { category: category || "none" })}
          description={category ? t("tryCategory") : place ? t("tryPlace") : t("checkBack")}
          // Widen the search if a filter is on; with none, leaders can start the next event themselves.
          action={place ? { label: t("showEverywhere"), onClick: () => choosePlace("") }
            : category ? { label: t("allCategories"), onClick: () => setCategory("") }
            : { label: t("create"), onClick: () => handleCreateEventClick() }}
        />
      ) : (
        <div className="space-y-12">
          {featured && <FeaturedEvent event={featured} />}
          {groups.filter(([, list]) => list.length > 0).map(([label, list]) => (
            <section key={label}>
              <h2 className="mb-4 text-lg font-bold tracking-tight">
                {t(label)} <span className="ml-1.5 font-sans text-base font-medium text-muted-foreground">{list.length}</span>
              </h2>
              <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:gap-y-8 md:grid-cols-2 lg:grid-cols-3">{list.map(card)}</div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

// The soonest event on a ruby band: the one thing on the page to look at first.
function FeaturedEvent({ event }: { event: EventDoc }) {
  const t = useTranslations("eventsPage");
  const start = eventStart(event);
  const end = event.endDateTime?.toDate?.() as Date | undefined;
  const days = start ? Math.floor((new Date(start).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / DAY) : null;
  const when = days === 0 ? t("today") : days === 1 ? t("tomorrow") : start && formatDate(start, { weekday: "long", day: "numeric", month: "long" });
  const capacity = event.capacity || 0;
  const spotsLeft = capacity > 0 ? capacity - (event.registeredCount || 0) : null;
  const virtual = event.locationType === "Virtual";
  const summary = toPlainText(event.description || "");
  return (
    <Link href={`/events/${event.id}`} className="group grid items-center gap-5 rounded-[28px] bg-primary p-3 text-primary-foreground shadow-lg shadow-primary/20 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] md:gap-8 md:p-4 md:pr-8">
      <div className="relative aspect-[16/10] overflow-hidden rounded-[20px]">
        {event.coverImageUrl ? (
          <StorageImage src={event.coverImageUrl} alt="" sizes="(max-width: 768px) 100vw, 640px" className="transition-transform duration-500 group-hover:scale-[1.03]" />
        ) : (
          <CoverArt category={event.category} color="#6E0B15" />
        )}
      </div>
      <div className="min-w-0 px-2 pb-3 md:px-0 md:pb-0">
        <p className="text-xs font-bold tracking-wider text-white/80 uppercase">
          {when}{spotsLeft !== null && spotsLeft > 0 && spotsLeft <= 10 ? ` · ${t("spotsLeft", { count: spotsLeft })}` : ""}
        </p>
        <h2 className="mt-2 font-brand text-2xl leading-tight font-bold tracking-tight md:text-3xl">{event.title}</h2>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-white/85">
          {start && <span className="inline-flex items-center gap-1.5"><Clock className="size-3.5" />{formatTime(start)}{end ? ` – ${formatTime(end)}` : ""}</span>}
          <span className="inline-flex min-w-0 items-center gap-1.5">{virtual ? <Video className="size-3.5" /> : <MapPin className="size-3.5" />}<span className="truncate">{eventPlace(event)}</span></span>
        </p>
        {summary && <p className="mt-3 line-clamp-3 text-sm text-white/85">{summary}</p>}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <span className="inline-flex h-10 items-center rounded-xl bg-white px-4 text-sm font-semibold text-[#9B111E] transition-transform group-hover:translate-x-0.5">{t("view")}</span>
          {(event.registeredCount || 0) > 0 && <span className="text-sm text-white/85">{t("going", { count: event.registeredCount })}</span>}
          {event.organizerName && <span className="text-sm text-white/85">{t("by", { name: event.organizerName })}</span>}
        </div>
      </div>
    </Link>
  );
}
