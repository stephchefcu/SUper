"use client";

import { useState, useEffect, useMemo } from "react";
import { useAuth } from "@/components/auth-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { ProfileCompletionCard, profileMissing } from "@/components/profile-completion";
import { ProfileEditDialog, isProfileSection, sectionTitle, type ProfileSection } from "@/components/profile-editor";
import { ProjectRow } from "@/components/project-tile";
import { ProfileHeader, HEADER_BUTTON, HEADER_BUTTON_MAIN } from "@/components/profile-header";
import { SectionTitle } from "@/components/section-title";
import { DateBlock, eventPlace, eventStart, formatTime } from "@/components/event-card";
import { branchGradeLine } from "@/components/branch-grade";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Award, Shield, QrCode, Pencil } from "lucide-react";
import { ShareMenu } from "@/components/share-menu";
import Link from "next/link";
import { db } from "@/lib/firebase";
import { collection, query, where, getDocs, orderBy, limit as dbLimit, collectionGroup, getDoc } from "firebase/firestore";
import { getWaitlistPositions, recentTickets } from "@/lib/events";
import { LINK_LABELS, profileLinkHref } from "@/lib/links";
import { countryName } from "@/lib/countries";
import { satMonthLabel } from "@/lib/people";
import { t } from "@/i18n/translate";
import { officerTitleFor } from "@/lib/projects";
import { formatDate } from "@/i18n/dates";
import { postTypeName } from "@/lib/post-types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GenericDoc { id: string; [key: string]: any }

// Which part of the profile a link opens for editing: /profile?edit=studies (Home's checklist and
// completion card), and the older /profile?tab=settings[#looking-for] links.
function sectionFromUrl(): ProfileSection | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const edit = params.get("edit");
  if (isProfileSection(edit)) return edit;
  if (params.get("tab") === "settings") return window.location.hash === "#looking-for" ? "lookingFor" : "about";
  return null;
}

export default function ProfilePage() {
  const { user } = useAuth();

  const [ledProjects, setLedProjects] = useState<GenericDoc[]>([]);
  const [joinedProjects, setJoinedProjects] = useState<GenericDoc[]>([]);
  const [myEvents, setMyEvents] = useState<GenericDoc[]>([]);
  const [activityFeed, setActivityFeed] = useState<GenericDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("overview");
  // The part of the profile being edited (one panel at a time), if any.
  const [editing, setEditing] = useState<ProfileSection | null>(sectionFromUrl);
  const closeEditor = () => {
    setEditing(null);
    // Don't reopen it on reload
    if (window.location.search || window.location.hash) window.history.replaceState(null, "", "/profile");
  };

  const userData = useMemo(() => user?.userData || {}, [user?.userData]);
  // Server-computed (Progressive Onboarding), the same value the 60% Collab gate checks.
  const completionScore: number = userData.profileCompletion ?? 0;

  // The four sections are independent, so they load in parallel (one round trip each, not six in
  // a row), and only when the signed-in user changes, not after every profile save.
  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;

    const loadProjects = async () => {
      const membershipsSnap = await getDocs(query(collectionGroup(db, 'members'), where('userId', '==', uid)));
      const led: GenericDoc[] = [];
      const joined: GenericDoc[] = [];
      await Promise.all(membershipsSnap.docs.map(async (docSnap) => {
        const projectRef = docSnap.ref.parent.parent;
        if (!projectRef) return;
        const projDoc = await getDoc(projectRef);
        if (!projDoc.exists()) return;
        const pData = { id: projDoc.id, ...projDoc.data(), roleTitle: docSnap.data().roleTitle, officerTitle: await officerTitleFor(docSnap) };
        if (docSnap.data().role === 'Leader') led.push(pData); else joined.push(pData);
      }));
      setLedProjects(led);
      setJoinedProjects(joined);
    };

    // Upcoming tickets only (not ended, not cancelled), with the attendee status
    const loadTickets = async () => {
      const attendeesSnap = await recentTickets(uid, 20);
      const myEventsList: GenericDoc[] = [];
      await Promise.all(attendeesSnap.docs.map(async (docSnap) => {
        const eventRef = docSnap.ref.parent.parent;
        if (!eventRef) return;
        // An event that is no longer readable (its project was archived) is skipped, not fatal.
        const evDoc = await getDoc(eventRef).catch(() => null);
        if (!evDoc) return;
        const ev = evDoc.data();
        const ended = (ev?.endDateTime?.toMillis?.() ?? 0) < Date.now();
        if (ev && !ended && ev.status !== "Cancelled") {
          myEventsList.push({ id: evDoc.id, ...ev, attendeeStatus: docSnap.data().status });
        }
      }));
      myEventsList.sort((a, b) => (a.startDateTime?.toMillis?.() ?? 0) - (b.startDateTime?.toMillis?.() ?? 0));
      const waitlisted = myEventsList.filter(e => e.attendeeStatus === "Waitlisted").map(e => e.id);
      const positions = await getWaitlistPositions(waitlisted).catch(() => ({} as Record<string, number>));
      setMyEvents(myEventsList.map(e => ({ ...e, waitlistPosition: positions[e.id] })));
    };

    const loadActivity = async () => {
      const actSnap = await getDocs(query(collection(db, "posts"), where("authorId", "==", uid), orderBy("createdAt", "desc"), dbLimit(5)));
      setActivityFeed(actSnap.docs.map(d => ({ id: d.id, ...d.data() })));
    };

    Promise.allSettled([loadProjects(), loadTickets(), loadActivity()]).then((results) => {
      results.forEach(r => { if (r.status === "rejected") console.error(r.reason); });
      setLoading(false);
    });
  }, [uid]);

  if (!user) return <div className="text-center py-24 font-bold">{t("eventPage.logInFirst")}</div>;

  const heroAvatar = userData.avatarUrl || user.photoURL;
  const isAdmin = userData.role === "SuperAdmin" || user.role === "SuperAdmin";

  // Active clubs first; archived ones (grayed out in the list) after them.
  const isArchived = (p: GenericDoc) => !!p.archivedAt || p.approvalStatus === "Archived";
  const projects: GenericDoc[] = [...ledProjects.map(p => ({ ...p, role: "Leader" })), ...joinedProjects.map(p => ({ ...p, role: "Member" }))]
    .sort((a, b) => Number(isArchived(a)) - Number(isArchived(b)));
  const externalLinks = Object.entries(userData.externalLinks || {})
    .map(([key, value]) => [key, typeof value === "string" ? profileLinkHref(key, value) : null] as const)
    .filter((l): l is readonly [string, string] => !!l[1]);

  return (
    // Laptops: your profile in the main column, and on the right how complete it is and your clubs
    // (as in the design). Phones: header, then those, then the tabs.
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
      <ProfileHeader
        name={user.displayName || userData.fullName || user.username || ""}
        username={user.username}
        avatarUrl={heroAvatar}
        bio={userData.bio}
        available={userData.isAvailableForProjects !== false}
        badges={isAdmin && <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold"><Shield className="size-3.5" /> {t("nav.admin")}</span>}
        onAvatarClick={() => setEditing("about")}
        emptyBio={
          <button type="button" onClick={() => setEditing("about")} className="text-left text-white/80 underline-offset-4 hover:text-white hover:underline">
            {t("profile.addBio")}
          </button>
        }
        stats={[
          // Active clubs only, the same count Home shows (archived ones stay in the list below)
          { key: "projects", value: projects.filter((p) => !isArchived(p)).length },
          { key: "followers", value: userData.followersCount || 0 },
        ]}
        actions={<>
          <Button onClick={() => setEditing("about")} className={HEADER_BUTTON_MAIN}><Pencil data-icon="inline-start" /> {t("profile.edit")}</Button>
          <ShareMenu path={`/@${user.username}`} title={user.displayName || `@${user.username}`} className={`${HEADER_BUTTON} border-transparent`} />
        </>}
        links={externalLinks.map(([key, url]) => ({ label: LINK_LABELS[key] || key, href: url }))}
      />

      </div>

      <aside className="min-w-0 space-y-8 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <ProfileCompletionCard score={completionScore} missing={profileMissing(user)} onEdit={setEditing} />
        <section>
          <SectionTitle title={t("nav.projects")} />
          {loading ? <ListSkeleton /> : projects.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("profile.noProjects")} <Link href="/clubs" className="font-semibold text-primary hover:underline">{t("profile.findOne")}</Link></p>
          ) : (
            <div className="divide-y divide-border">
              {projects.map(p => <ProjectRow key={p.id} project={p} role={p.role} roleTitle={p.roleTitle} officerTitle={p.officerTitle} />)}
            </div>
          )}
        </section>
      </aside>

      <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="w-full min-w-0 gap-8 lg:col-start-1 lg:row-start-2">
        <TabsList className="w-full justify-start overflow-x-auto no-scrollbar sm:w-fit">
          <TabsTrigger value="overview" className="flex-none">{t("profile.overview")}</TabsTrigger>
          <TabsTrigger value="tickets" className="flex-none [&_svg]:hidden sm:[&_svg]:block"><QrCode /> {t("eventsPage.ticketsTab")}</TabsTrigger>
        </TabsList>

        {/* Overview: what others see, plus your own posts with their review status */}
        <TabsContent value="overview" className="space-y-10 outline-hidden">
          <MyProfileSections user={user} onEdit={setEditing} />

          <Link href="/profile/record" className="group flex items-center gap-4 rounded-2xl border border-border bg-card p-4 transition-colors hover:bg-muted">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Award className="size-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-heading">{t("record.title")}</span>
              <span className="block text-sm text-muted-foreground">{t("record.cardHint")}</span>
            </span>
          </Link>

          <section>
            <SectionTitle title={t("profile.yourPosts")} />
            {loading ? <ListSkeleton /> : activityFeed.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("profile.nothingPosted")} <Link href="/dashboard?compose=1" className="font-semibold text-primary hover:underline">{t("profile.shareInCommunity")}</Link></p>
            ) : (
              <div className="space-y-6">
                {activityFeed.map(post => (
                  <article key={post.id} className="border-l-[3px] border-primary pl-4">
                    <p className="text-xs font-semibold tracking-wide text-primary uppercase">{postTypeName(post.postType || post.type)}</p>
                    <p className="mt-1 line-clamp-3 whitespace-pre-line">{post.content || post.title}</p>
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      {post.createdAt?.toDate ? formatDate(post.createdAt.toDate(), { day: "numeric", month: "short", year: "numeric" }) : t("profile.justNow")}
                      {post.isQuarantined && !post.isDeleted && <span className="font-semibold text-primary"> · {t("community.heldPost")}</span>}
                      {post.isDeleted && <span className="font-semibold"> · {t("profile.removed")}</span>}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>
        </TabsContent>

        {/* My tickets: upcoming events, as rows */}
        <TabsContent value="tickets" className="outline-hidden">
          {loading ? <ListSkeleton /> : myEvents.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("profile.noTickets")} <Link href="/events" className="font-semibold text-primary hover:underline">{t("dashboard.browseEvents")}</Link></p>
          ) : (
            <div className="divide-y divide-border">
              {myEvents.map(e => {
                const start = eventStart(e);
                const waitlisted = e.attendeeStatus === "Waitlisted";
                return (
                  <div key={e.id} className="flex items-center gap-4 py-3.5 first:pt-0">
                    <DateBlock date={start} highlight={!waitlisted} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/events/${e.id}`} className="block truncate font-semibold hover:text-primary">{e.title}</Link>
                      <p className="truncate text-sm text-muted-foreground">
                        {[start ? formatTime(start) : null, eventPlace(e)].filter(Boolean).join(" · ")}
                      </p>
                      <p className={`mt-0.5 text-xs font-semibold ${waitlisted ? "text-muted-foreground" : e.attendeeStatus === "CheckedIn" ? "text-success" : "text-primary"}`}>
                        {waitlisted ? (e.waitlistPosition ? t("events.waitlistPosition", { n: e.waitlistPosition }) : t("events.waitlisted")) : e.attendeeStatus === "CheckedIn" ? t("events.checkedIn") : t("profile.registered")}
                      </p>
                    </div>
                    <Link href={`/events/${e.id}`} className={buttonVariants({ variant: waitlisted ? "outline" : "default", size: "sm", className: "shrink-0" })}>
                      {waitlisted ? t("eventsPage.view") : <><QrCode data-icon="inline-start" /> {t("eventPage.ticket")}</>}
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

      </Tabs>

      {editing && <ProfileEditDialog key={editing} section={editing} onClose={closeEditor} />}
    </div>
  );
}

// Your own profile's details, in the parts you edit them by: each card has an Edit button that opens
// just its fields, and an empty part invites you to fill it in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function MyProfileSections({ user, onEdit }: { user: { userData?: Record<string, any> }; onEdit: (s: ProfileSection) => void }) {
  const d = user.userData || {};
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : []);
  const place = d.country ? [d.city, countryName(d.country)].filter(Boolean).join(", ") : "";
  const sections: { key: ProfileSection; empty: string; rows: { label: string; values: string[]; note?: string }[] }[] = [
    { key: "school", empty: t("profile.emptySchool"), rows: [
      { label: t("branch.label"), values: [branchGradeLine(d)].filter(Boolean) },
      { label: t("people.livesIn"), values: place ? [place] : [], note: t("profile.onlyYou") },
    ] },
    { key: "studies", empty: t("profile.emptyStudies"), rows: [
      { label: t("profile.wantsToStudy"), values: d.intendedMajor && d.intendedMajor !== "none" ? [d.intendedMajor] : [] },
      { label: t("profile.dreamUniversity"), values: d.dreamUniversity && d.dreamUniversity !== "none" ? [d.dreamUniversity] : [] },
      { label: t("profile.satMonth"), values: typeof d.satMonth === "string" && d.satMonth ? [satMonthLabel(d.satMonth)] : [] },
      { label: t("profile.skills"), values: list(d.skills) },
      { label: t("profile.languages"), values: list(d.languages) },
    ] },
    { key: "lookingFor", empty: t("profile.emptyLookingFor"), rows: [
      { label: t("people.lookingFor"), values: list(d.goals).map((g) => t(`people.goals.${g}`)) },
    ] },
    { key: "links", empty: t("profile.emptyLinks"), rows: Object.entries(LINK_LABELS).map(([key, name]) => ({
      label: name, values: typeof d.externalLinks?.[key] === "string" && d.externalLinks[key] ? [d.externalLinks[key]] : [],
    })) },
  ];

  return (
    <div className="grid gap-4">
      {sections.map(({ key, empty, rows }) => {
        const filled = rows.filter((r) => r.values.length > 0);
        const title = sectionTitle(key);
        return (
          <section key={key} aria-labelledby={`profile-${key}`} className="rounded-2xl border border-border p-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id={`profile-${key}`} className="font-bold tracking-tight">{title}</h2>
              <Button variant="ghost" size="sm" onClick={() => onEdit(key)} aria-label={t("profile.editSection", { section: title })} className="-my-1 -mr-2">
                <Pencil data-icon="inline-start" /> {t("profile.editShort")}
              </Button>
            </div>
            {filled.length === 0 ? (
              <button type="button" onClick={() => onEdit(key)} className="text-left text-sm text-muted-foreground hover:text-foreground">
                {empty}
              </button>
            ) : (
              <dl className="space-y-3">
                {filled.map((r) => (
                  <div key={r.label}>
                    {key !== "lookingFor" && (
                      <dt className="mb-1 text-xs font-semibold text-muted-foreground">
                        {r.label}
                        {r.note && <span className="font-normal"> · {r.note}</span>}
                      </dt>
                    )}
                    <dd className="flex flex-wrap gap-1.5">
                      {r.values.map((v) => <span key={v} className="max-w-full truncate rounded-full bg-secondary px-3 py-1 text-sm font-medium">{v}</span>)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        );
      })}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-3">
      {[1, 2].map((i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-secondary" />)}
    </div>
  );
}

