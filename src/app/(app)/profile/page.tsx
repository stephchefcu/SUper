"use client";

import { useState, useEffect, useMemo } from "react";
import { useAuth } from "@/components/auth-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { ProfileCompletionCard } from "@/components/profile-completion";
import { ProjectRow } from "@/components/project-tile";
import { ProfileHeader, ProfileDetails, HEADER_BUTTON, HEADER_BUTTON_MAIN } from "@/components/profile-header";
import { SectionTitle } from "@/components/section-title";
import { DateBlock, eventPlace, eventStart, formatTime } from "@/components/event-card";
import { Input } from "@/components/ui/input";
import { BranchGradeFields } from "@/components/branch-grade";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSettings } from "@/lib/useSettings";
import { Award, Shield, Share2, Settings, QrCode, Pencil } from "lucide-react";
import Link from "next/link";
import { db, auth } from "@/lib/firebase";
import { updateProfile } from "firebase/auth";
import { collection, query, where, getDocs, orderBy, limit as dbLimit, collectionGroup, getDoc } from "firebase/firestore";

import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { getWaitlistPositions } from "@/lib/events";

import { ImageUpload } from "@/components/image-upload";
import { toast } from "sonner";
import { errorText } from "@/lib/errors";
import { LINK_LABELS, profileLinkHref } from "@/lib/links";
import { SearchSelect, SearchMultiSelect } from "@/components/search-select";
import { PlaceFields } from "@/components/place-fields";
import { intlLocale, t } from "@/i18n/translate";
import { postTypeName } from "@/lib/post-types";
import { GOALS, GOALS_MAX } from "@/lib/people";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GenericDoc { id: string; [key: string]: any }

export default function ProfilePage() {
  const { user, reloadUser } = useAuth();

  const [ledProjects, setLedProjects] = useState<GenericDoc[]>([]);
  const [joinedProjects, setJoinedProjects] = useState<GenericDoc[]>([]);
  const [myEvents, setMyEvents] = useState<GenericDoc[]>([]);
  const [activityFeed, setActivityFeed] = useState<GenericDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const { settings } = useSettings();

  // Settings State
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [intendedMajor, setIntendedMajor] = useState("");
  const [dreamUni, setDreamUni] = useState("");
  const [country, setCountry] = useState("");
  const [city, setCity] = useState("");
  const [skills, setSkills] = useState<string[]>([]);
  const [languagesStr, setLanguagesStr] = useState("");
  // Structured social links (the only place contact handles are allowed; no DMs in SUper)
  const [links, setLinks] = useState({ linkedin: "", github: "", instagram: "", telegram: "" });
  const [avatarUrl, setAvatarUrl] = useState("");
  // /profile?tab=settings (from Settings → Privacy / Account) opens the settings tab.
  const [tab, setTab] = useState(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("tab") === "settings" ? "settings" : "overview");
  // /profile?tab=settings#looking-for (Home's Getting started): the section shows only once the
  // profile has loaded, so the browser's own jump to it misses; scroll there when it appears.
  const signedIn = !!user;
  useEffect(() => {
    const id = signedIn && tab === "settings" ? window.location.hash.slice(1) : "";
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }));
  }, [signedIn, tab]);
  // What the student is looking for (people finder), and who sees what (updatePrivacy).
  const [goals, setGoals] = useState<string[]>([]);
  const [satMonth, setSatMonth] = useState("");
  const [branch, setBranch] = useState("");
  const [grade, setGrade] = useState("");
  // Profile Completion logic
  const userData = useMemo(() => user?.userData || {}, [user?.userData]);
  // Server-computed (Progressive Onboarding), the same value the 60% Collab gate checks.
  const completionScore: number = userData.profileCompletion ?? 0;

  // The form starts from the saved profile, and starts over whenever the saved profile changes.
  const [filledFrom, setFilledFrom] = useState<typeof userData | null>(null);
  if (user && userData !== filledFrom) {
    setFilledFrom(userData);
    setDisplayName(user.displayName || "");
    setBio(userData.bio || "");
    setIntendedMajor(userData.intendedMajor || "");
    setDreamUni(userData.dreamUniversity || "");
    setCountry(userData.country || "");
    setCity(userData.city || "");
    setSkills(Array.isArray(userData.skills) ? userData.skills : []);
    setLanguagesStr((userData.languages || []).join(", "));
    setLinks({
      linkedin: userData.externalLinks?.linkedin || "",
      github: userData.externalLinks?.github || "",
      instagram: userData.externalLinks?.instagram || "",
      telegram: userData.externalLinks?.telegram || "",
    });
    setAvatarUrl(user.photoURL || "");
    setGoals(Array.isArray(userData.goals) ? userData.goals : []);
    setSatMonth(typeof userData.satMonth === "string" ? userData.satMonth : "");
    setBranch(typeof userData.branch === "string" ? userData.branch : "");
    setGrade(typeof userData.grade === "string" ? userData.grade : "");
  }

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
        const pData = { id: projDoc.id, ...projDoc.data() };
        if (docSnap.data().role === 'Leader') led.push(pData); else joined.push(pData);
      }));
      setLedProjects(led);
      setJoinedProjects(joined);
    };

    // Upcoming tickets only (not ended, not cancelled), with the attendee status
    const loadTickets = async () => {
      const attendeesSnap = await getDocs(query(collectionGroup(db, 'attendees'), where('userId', '==', uid)));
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

  const handleSave = async () => {
    if (!user) return;
    setSaving(true);
    try {
      if (auth.currentUser && avatarUrl !== user.photoURL) {
        await updateProfile(auth.currentUser, { photoURL: avatarUrl });
      }

      // Public profile fields are written only by the updateProfile callable (screened, rate limited)
      await httpsCallable(functions, "updateProfile")({
        fullName: displayName,
        bio,
        avatarUrl,
        intendedMajor: intendedMajor === "none" ? "" : intendedMajor,
        dreamUniversity: dreamUni === "none" ? "" : dreamUni,
        skills,
        languages: languagesStr.split(",").map(s => s.trim()).filter(Boolean),
        externalLinks: links,
        goals,
        satMonth,
        branch,
        ...(["staff", "mentor"].includes(grade) ? {} : { grade }),
        country,
        city: country ? city : "",
      });
      await reloadUser();
      toast.success(t("profile.saved"));
    } catch (e) {
      console.error(e);
      if ((e as { code?: string })?.code === 'auth/requires-recent-login') {
        toast.error(t("profile.recentLogin"));
      } else {
        toast.error(errorText(e, t("profile.saveFailed")));
      }
    } finally {
      setSaving(false);
    }
  };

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
  const label = "text-sm font-semibold";

  return (
    <div className="max-w-4xl space-y-8">
      <ProfileHeader
        name={displayName || user.username || ""}
        username={user.username}
        avatarUrl={heroAvatar}
        bio={userData.bio}
        available={userData.isAvailableForProjects !== false}
        badges={isAdmin && <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold"><Shield className="size-3.5" /> {t("nav.admin")}</span>}
        emptyBio={
          <button type="button" onClick={() => setTab("settings")} className="text-left text-white/80 underline-offset-4 hover:text-white hover:underline">
            {t("profile.addBio")}
          </button>
        }
        stats={[
          // Active clubs only, the same count Home shows (archived ones stay in the list below)
          { key: "projects", value: projects.filter((p) => !isArchived(p)).length },
          { key: "followers", value: userData.followersCount || 0 },
        ]}
        actions={<>
          <Button onClick={() => setTab("settings")} className={HEADER_BUTTON_MAIN}><Pencil data-icon="inline-start" /> {t("profile.edit")}</Button>
          <Button onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/@${user.username}`); toast.success(t("profile.linkCopied")); }} className={HEADER_BUTTON}>
            <Share2 data-icon="inline-start" /> {t("profile.share")}
          </Button>
        </>}
        links={externalLinks.map(([key, url]) => ({ label: LINK_LABELS[key] || key, href: url }))}
      />

      <ProfileCompletionCard score={completionScore} onAction={() => setTab("settings")} />

      <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="w-full gap-8">
        {/* Editing opens from the header's "Edit profile"; while editing, a title and Close replace the tabs. */}
        {tab === "settings" ? (
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold tracking-tight">{t("profile.edit")}</h2>
            <Button variant="ghost" onClick={() => setTab("overview")}>{t("common.close")}</Button>
          </div>
        ) : (
          <TabsList className="w-full justify-start overflow-x-auto no-scrollbar sm:w-fit">
            <TabsTrigger value="overview" className="flex-none">{t("profile.overview")}</TabsTrigger>
            <TabsTrigger value="tickets" className="flex-none [&_svg]:hidden sm:[&_svg]:block"><QrCode /> {t("eventsPage.ticketsTab")}</TabsTrigger>
          </TabsList>
        )}

        {/* Overview: what others see, plus your own posts with their review status */}
        <TabsContent value="overview" className="space-y-10 outline-hidden">
          <ProfileDetails profile={userData} />

          <Link href="/profile/record" className="group flex items-center gap-4 rounded-2xl border border-border bg-card p-4 transition-colors hover:bg-muted">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Award className="size-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-heading">{t("record.title")}</span>
              <span className="block text-sm text-muted-foreground">{t("record.cardHint")}</span>
            </span>
          </Link>

          <section>
            <SectionTitle title={t("nav.projects")} />
            {loading ? <ListSkeleton /> : projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("profile.noProjects")} <Link href="/clubs" className="font-semibold text-primary hover:underline">{t("profile.findOne")}</Link></p>
            ) : (
              <div className="divide-y divide-border">
                {projects.map(p => <ProjectRow key={p.id} project={p} role={p.role} />)}
              </div>
            )}
          </section>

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
                      {post.createdAt?.toDate ? post.createdAt.toDate().toLocaleDateString(intlLocale(), { day: "numeric", month: "short", year: "numeric" }) : t("profile.justNow")}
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

        {/* Settings: sections separated by space, one Save at the end */}
        <TabsContent value="settings" className="space-y-10 outline-hidden">
          <section className="space-y-4">
            <SectionTitle title={t("profile.personal")} className="mb-0" />
            <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
              <div className="space-y-2">
                <label className={label}>{t("profile.picture")}</label>
                <ImageUpload value={avatarUrl} onChange={setAvatarUrl} aspectRatio="1:1" />
              </div>
              <div className="min-w-0 flex-1 space-y-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className={label}>{t("profile.displayName")}</label>
                    <Input value={displayName} onChange={e=>setDisplayName(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <label className={label}>{t("insights.csvUsername")}</label>
                    <Input value={user.username || ""} disabled className="cursor-not-allowed opacity-60" />
                  </div>
                </div>
                <div className="space-y-2">
                  <label className={label}>{t("profile.bio")}</label>
                  <Textarea value={bio} onChange={e=>setBio(e.target.value)} placeholder={t("profile.bioPlaceholder")} className="min-h-[100px] resize-none" />
                </div>
              </div>
            </div>
          </section>

          <section className="space-y-4">
            <div>
              <SectionTitle title={t("profile.whereYouLive")} className="mb-0" />
              <p className="mt-1 text-sm text-muted-foreground">{t("profile.whereYouLiveHint")}</p>
            </div>
            <PlaceFields idPrefix="profile" country={country} city={city} onCountry={setCountry} onCity={setCity} />
          </section>

          <section className="space-y-4">
            <SectionTitle title={t("profile.studies")} className="mb-0" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor="profile-major" className={label}>{t("profile.major")}</label>
                <SearchSelect id="profile-major" value={intendedMajor === "none" ? "" : intendedMajor} onChange={setIntendedMajor}
                  options={settings.majors} placeholder={t("profile.undecidedPlaceholder")} />
              </div>
              <div className="space-y-2">
                <label htmlFor="profile-university" className={label}>{t("profile.dreamUniversity")}</label>
                <SearchSelect id="profile-university" value={dreamUni === "none" ? "" : dreamUni} onChange={setDreamUni}
                  options={settings.universities} placeholder={t("profile.undecidedPlaceholder")} />
              </div>
              <div className="space-y-2 md:col-span-2">
                <label htmlFor="profile-skills" className={label}>{t("profile.skills")}</label>
                <SearchMultiSelect id="profile-skills" values={skills} onChange={setSkills} options={settings.skills}
                  max={30} allowCustom placeholder={skills.length ? t("profile.addAnother") : t("profile.skillPlaceholder")} />
              </div>
              <div className="space-y-2">
                <label className={label}>{t("profile.languages")}</label>
                <Input value={languagesStr} onChange={e=>setLanguagesStr(e.target.value)} placeholder={t("profile.languagesPlaceholder")} />
                <p className="text-xs text-muted-foreground">{t("profile.commas")}</p>
              </div>
            </div>
          </section>

          <section id="looking-for" className="scroll-mt-8 space-y-4">
            <div>
              <SectionTitle title={t("people.lookingFor")} className="mb-1" />
              <p className="text-sm text-muted-foreground">{t("people.goalsHint", { max: GOALS_MAX })}</p>
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t("people.lookingFor")}>
              {GOALS.map((g) => {
                const on = goals.includes(g);
                return (
                  <button key={g} type="button" aria-pressed={on} disabled={!on && goals.length >= GOALS_MAX}
                    onClick={() => setGoals((list) => (on ? list.filter((x) => x !== g) : [...list, g]))}
                    className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors disabled:opacity-40 ${on ? "border-foreground bg-foreground text-background" : "border-border hover:bg-secondary"}`}>
                    {t(`people.goals.${g}`)}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="space-y-3">
            <SectionTitle title={t("branch.label")} className="mb-0" />
            <BranchGradeFields branch={branch} grade={grade} onBranch={setBranch} onGrade={setGrade} />
          </section>

          <section className="space-y-2">
            <label htmlFor="profile-sat" className="block text-sm font-semibold">{t("profile.satMonth")}</label>
            <div className="flex max-w-sm gap-2">
              <Input id="profile-sat" type="month" value={satMonth} onChange={(e) => setSatMonth(e.target.value)} />
              {satMonth && <Button type="button" variant="ghost" onClick={() => setSatMonth("")}>{t("profile.satClear")}</Button>}
            </div>
            <p className="text-sm text-muted-foreground">{t("profile.satHint")}</p>
          </section>

          <section className="space-y-4">
            <div>
              <SectionTitle title={t("profile.links")} className="mb-1" />
              <p className="text-sm text-muted-foreground">{t("profile.linksHint")}</p>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {([
                ["telegram", "Telegram", "@username"],
                ["instagram", "Instagram", "@username"],
                ["linkedin", "LinkedIn", "https://linkedin.com/in/..."],
                ["github", "GitHub", t("profile.usernamePlaceholder")],
              ] as const).map(([key, name, placeholder]) => (
                <div key={key} className="space-y-2">
                  <label className={label}>{name}</label>
                  <Input value={links[key]} onChange={e => setLinks(l => ({ ...l, [key]: e.target.value }))} placeholder={placeholder} />
                </div>
              ))}
            </div>
          </section>

          <Link href="/settings" className="flex items-center justify-between gap-3 rounded-2xl border border-border p-4 transition-colors hover:bg-muted">
            <span>
              <span className="block text-sm font-semibold">{t("profile.moreInSettings")}</span>
              <span className="block text-xs text-muted-foreground">{t("profile.moreInSettingsHint")}</span>
            </span>
            <Settings className="size-5 shrink-0 text-muted-foreground" />
          </Link>

          <div className="sticky bottom-20 z-10 flex justify-end md:bottom-4">
            <Button size="lg" onClick={handleSave} disabled={saving} className="px-10 shadow-lg shadow-primary/20">
              {saving ? t("common.saving") : t("eventForm.save")}
            </Button>
          </div>

        </TabsContent>
      </Tabs>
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

