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
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSettings } from "@/lib/useSettings";
import { Shield, Share2, Settings, Bookmark, QrCode, Pencil } from "lucide-react";
import Link from "next/link";
import { db, auth } from "@/lib/firebase";
import { updatePassword, updateProfile, reauthenticateWithCredential, reauthenticateWithPopup, EmailAuthProvider, GoogleAuthProvider } from "firebase/auth";
import { collection, query, where, getDocs, doc, updateDoc, orderBy, limit as dbLimit, collectionGroup, getDoc } from "firebase/firestore";

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { getWaitlistPositions } from "@/lib/events";

import { ImageUpload } from "@/components/image-upload";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { stripMarkdown } from "@/lib/text";
import { errorText } from "@/lib/errors";
import { LINK_LABELS, profileLinkHref } from "@/lib/links";
import { SearchSelect, SearchMultiSelect } from "@/components/search-select";
import { PlaceFields } from "@/components/place-fields";
import { intlLocale, t, tRich } from "@/i18n/translate";
import { postTypeName } from "@/lib/post-types";
import { TelegramConnect } from "@/components/telegram-connect";
import { PersonAvatar } from "@/components/person-avatar";
import { Segmented } from "@/components/segmented";
import { GOALS, GOALS_MAX, peopleApi, privacyFrom, useBlockedPeople, type LinkVisibility, type PrivacySettings } from "@/lib/people";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GenericDoc { id: string; [key: string]: any }

export default function ProfilePage() {
  const { user, reloadUser } = useAuth();

  const [ledProjects, setLedProjects] = useState<GenericDoc[]>([]);
  const [joinedProjects, setJoinedProjects] = useState<GenericDoc[]>([]);
  const [myEvents, setMyEvents] = useState<GenericDoc[]>([]);
  const [activityFeed, setActivityFeed] = useState<GenericDoc[]>([]);
  const [reports, setReports] = useState<GenericDoc[]>([]);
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
  const [tab, setTab] = useState("overview");
  // notificationPrefs in /private/account; the server skips a notification type that is turned off
  const [notificationPrefs, setNotificationPrefs] = useState({ eventReminders: true, applicationUpdates: true, collabRequests: true, mentions: true, comments: true, contacts: true });
  // What the student is looking for (people finder), and who sees what (updatePrivacy).
  const [goals, setGoals] = useState<string[]>([]);
  const [privacy, setPrivacy] = useState<PrivacySettings>(privacyFrom(undefined));
  const blockedPeople = useBlockedPeople();
  const [unblocking, setUnblocking] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deletePosts, setDeletePosts] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [blockingProjects, setBlockingProjects] = useState<{ id: string; name: string }[]>([]);
  const usesPassword = !!auth.currentUser?.providerData.some(p => p.providerId === "password");

  // Flow: Account Deletion. Re-authenticate (the server requires a sign-in from the last 5 minutes),
  // then start the 14-day grace period and sign out.
  const handleRequestDeletion = async () => {
    const current = auth.currentUser;
    if (!current) return;
    setDeleting(true);
    setBlockingProjects([]);
    try {
      if (usesPassword) {
        await reauthenticateWithCredential(current, EmailAuthProvider.credential(current.email || "", deletePassword));
      } else {
        await reauthenticateWithPopup(current, new GoogleAuthProvider());
      }
      await current.getIdToken(true);
      await httpsCallable(functions, "requestDeletion")({ confirmUsername: deleteConfirm.trim(), deletePosts });
      toast.success(t("profile.deletionScheduled"));
      await auth.signOut();
      window.location.href = "/";
    } catch (e) {
      const err = e as { code?: string; message?: string; details?: { projects?: { id: string; name: string }[] } };
      if (err.details?.projects?.length) setBlockingProjects(err.details.projects);
      const wrongPassword = err.code === "auth/wrong-password" || err.code === "auth/invalid-credential";
      toast.error(wrongPassword ? t("profile.wrongPassword") : errorText(err, t("profile.deleteFailed")));
    } finally {
      setDeleting(false);
    }
  };


  // Profile Completion logic
  const userData = useMemo(() => user?.userData || {}, [user?.userData]);
  // Server-computed (Progressive Onboarding), the same value the 60% Collab gate checks.
  const completionScore: number = userData.profileCompletion ?? 0;

  useEffect(() => {
    if (user && userData) {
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
      setNotificationPrefs({
        eventReminders: userData.notificationPrefs?.eventReminders ?? true,
        applicationUpdates: userData.notificationPrefs?.applicationUpdates ?? true,
        collabRequests: userData.notificationPrefs?.collabRequests ?? true,
        mentions: userData.notificationPrefs?.mentions ?? true,
        comments: userData.notificationPrefs?.comments ?? true,
        contacts: userData.notificationPrefs?.contacts ?? true,
      });
      setGoals(Array.isArray(userData.goals) ? userData.goals : []);
      setPrivacy(privacyFrom(userData));
    }
  }, [user, userData]);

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

    const loadReports = async () => {
      const rSnap = await getDocs(query(collection(db, "mindspark_reports"), where("userId", "==", uid), orderBy("createdAt", "desc"), dbLimit(20)));
      setReports(rSnap.docs.map(d => ({ id: d.id, ...d.data() })));
    };

    Promise.allSettled([loadProjects(), loadTickets(), loadActivity(), loadReports()]).then((results) => {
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
      if (newPassword && newPassword.length < 8) {
        toast.error(t("profile.passwordShort"));
        return;
      }
      if (auth.currentUser && newPassword) {
        await updatePassword(auth.currentUser, newPassword);
        setNewPassword("");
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
        country,
        city: country ? city : "",
      });
      // Privacy settings (who sees links, search, city, contact requests), only when changed.
      const saved = privacyFrom(userData);
      if ((Object.keys(privacy) as (keyof PrivacySettings)[]).some((k) => privacy[k] !== saved[k])) {
        await peopleApi.privacy(privacy);
      }
      // Notification preferences live on the owner-only private doc
      await updateDoc(doc(db, `users/${user.uid}/private/account`), {
        notificationPrefs: {
          ...notificationPrefs,
        }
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

  const projects = [...ledProjects.map(p => ({ ...p, role: "Leader" })), ...joinedProjects.map(p => ({ ...p, role: "Member" }))];
  const externalLinks = Object.entries(userData.externalLinks || {})
    .map(([key, value]) => [key, typeof value === "string" ? profileLinkHref(key, value) : null] as const)
    .filter((l): l is readonly [string, string] => !!l[1]);
  const label = "text-sm font-semibold";

  return (
    <div className="mx-auto max-w-4xl space-y-8">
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
          { key: "projects", value: projects.length },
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
        <TabsList className="w-full justify-start overflow-x-auto no-scrollbar sm:w-auto">
          <TabsTrigger value="overview" className="flex-none">{t("profile.overview")}</TabsTrigger>
          <TabsTrigger value="tickets" className="flex-none [&_svg]:hidden sm:[&_svg]:block"><QrCode /> {t("eventsPage.ticketsTab")}</TabsTrigger>
          <TabsTrigger value="vault" className="flex-none [&_svg]:hidden sm:[&_svg]:block"><Bookmark /> {t("profile.vault")}</TabsTrigger>
          <TabsTrigger value="settings" className="flex-none [&_svg]:hidden sm:[&_svg]:block"><Settings /> {t("profile.settings")}</TabsTrigger>
        </TabsList>

        {/* Overview: what others see, plus your own posts with their review status */}
        <TabsContent value="overview" className="space-y-10 outline-hidden">
          <ProfileDetails profile={userData} />

          <section>
            <SectionTitle title={t("nav.projects")} />
            {loading ? <ListSkeleton /> : projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("profile.noProjects")} <Link href="/projects" className="font-semibold text-primary hover:underline">{t("profile.findOne")}</Link></p>
            ) : (
              <div className="divide-y divide-border">
                {projects.map(p => <ProjectRow key={p.id} project={p} role={p.role} />)}
              </div>
            )}
          </section>

          <section>
            <SectionTitle title={t("profile.yourPosts")} />
            {loading ? <ListSkeleton /> : activityFeed.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("profile.nothingPosted")} <Link href="/community" className="font-semibold text-primary hover:underline">{t("profile.shareInCommunity")}</Link></p>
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

        {/* Private vault: saved MindSpark reports */}
        <TabsContent value="vault" className="outline-hidden">
          {reports.length === 0 ? (
            <div className="space-y-1">
              <p className="font-semibold">{t("profile.vaultEmpty")}</p>
              <p className="max-w-md text-sm text-muted-foreground">
                {tRich("profile.vaultHint", { link: (chunks: React.ReactNode) => <Link href="/mindspark" className="font-semibold text-primary hover:underline">{chunks}</Link> })}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {reports.map(r => (
                <article key={r.id} className="space-y-1.5 py-4 first:pt-0">
                  <div className="flex items-start justify-between gap-4">
                    <h3 className="font-semibold leading-snug">{stripMarkdown(r.generatedTitle || t("profile.reportTitle"))}</h3>
                    <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary capitalize">{r.aiPersona}Spark</span>
                  </div>
                  <p className="line-clamp-3 text-sm text-muted-foreground">{stripMarkdown(r.theVerdict)}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.createdAt?.toDate ? r.createdAt.toDate().toLocaleDateString(intlLocale(), { dateStyle: "medium" }) : t("profile.justNow")}
                  </p>
                </article>
              ))}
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

          <section className="space-y-4">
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
                    className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors disabled:opacity-40 ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary"}`}>
                    {t(`people.goals.${g}`)}
                  </button>
                );
              })}
            </div>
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

          <section className="space-y-4">
            <div>
              <SectionTitle title={t("people.privacyTitle")} className="mb-1" />
              <p className="text-sm text-muted-foreground">{t("people.privacyHint")}</p>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-semibold">{t("people.linksWho")}</p>
              <Segmented<LinkVisibility> value={privacy.links} onChange={(v) => setPrivacy((p) => ({ ...p, links: v }))}
                className="max-w-md"
                options={(["nobody", "connections", "everyone"] as const).map((v) => ({ value: v, label: t(`people.linksVisibility.${v}`) }))} />
              <p className="text-xs text-muted-foreground">{t(`people.linksVisibilityHint.${privacy.links}`)}</p>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-semibold">{t("people.goingWho")}</p>
              <Segmented<LinkVisibility> value={privacy.showGoing} onChange={(v) => setPrivacy((p) => ({ ...p, showGoing: v }))}
                className="max-w-md"
                options={(["nobody", "connections", "everyone"] as const).map((v) => ({ value: v, label: t(`people.linksVisibility.${v}`) }))} />
              <p className="text-xs text-muted-foreground">{t(`people.goingHint.${privacy.showGoing}`)}</p>
            </div>
            <div className="divide-y divide-border">
              {([
                ["discoverable", privacy.discoverable],
                ["showCity", privacy.showCity],
                ["contactRequests", privacy.contactRequests === "everyone"],
              ] as const).map(([key, on]) => (
                <div key={key} className="flex items-center justify-between gap-4 py-3 first:pt-0">
                  <div>
                    <p className="text-sm font-semibold">{t(`people.privacy.${key}`)}</p>
                    <p className="text-sm text-muted-foreground">{t(`people.privacyHints.${key}`)}</p>
                  </div>
                  <Switch checked={on} onCheckedChange={(v) => setPrivacy((p) => key === "contactRequests"
                    ? { ...p, contactRequests: v ? "everyone" : "nobody" } : { ...p, [key]: !!v })} />
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-4">
            <SectionTitle title={t("profile.notifications")} className="mb-0" />
            <TelegramConnect />
            <div className="divide-y divide-border">
              {([
                "eventReminders", "applicationUpdates", "collabRequests", "contacts", "mentions", "comments",
              ] as const).map((key) => (
                <div key={key} className="flex items-center justify-between gap-4 py-3 first:pt-0">
                  <div>
                    <p className="text-sm font-semibold">{t(`profile.prefs.${key}`)}</p>
                    <p className="text-sm text-muted-foreground">{t(`profile.prefsHint.${key}`)}</p>
                  </div>
                  <Switch checked={notificationPrefs[key]} onCheckedChange={(v) => setNotificationPrefs(p => ({ ...p, [key]: !!v }))} />
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-4">
            <div>
              <SectionTitle title={t("people.blockedTitle")} className="mb-1" />
              <p className="text-sm text-muted-foreground">{t("people.blockedHint")}</p>
            </div>
            {blockedPeople.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("people.blockedEmpty")}</p>
            ) : (
              <div className="divide-y divide-border">
                {blockedPeople.map((b) => (
                  <div key={b.uid} className="flex items-center gap-3 py-2.5 first:pt-0">
                    <PersonAvatar name={b.name || b.username} src={b.avatarUrl} size={36} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{b.name || b.username}</p>
                      {b.username && <p className="truncate text-xs text-muted-foreground">@{b.username}</p>}
                    </div>
                    <Button size="sm" variant="outline" disabled={unblocking === b.uid} onClick={async () => {
                      setUnblocking(b.uid);
                      try {
                        await peopleApi.unblock({ uid: b.uid });
                        toast.success(t("people.unblocked", { name: b.name || b.username }));
                      } catch (e) {
                        toast.error(errorText(e));
                      } finally {
                        setUnblocking(null);
                      }
                    }}>{t("people.unblock")}</Button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-4">
            <SectionTitle title={t("profile.password")} className="mb-0" />
            <div className="max-w-md space-y-2">
              <Input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder={t("profile.newPasswordPlaceholder")} aria-label={t("profile.newPassword")} />
              <p className="text-xs text-muted-foreground">{t("profile.passwordHint")}</p>
            </div>
          </section>

          <div className="sticky bottom-20 z-10 flex justify-end md:bottom-4">
            <Button size="lg" onClick={handleSave} disabled={saving} className="px-10 shadow-lg shadow-primary/20">
              {saving ? t("common.saving") : t("eventForm.save")}
            </Button>
          </div>

          <section className="space-y-2">
            <SectionTitle title={t("profile.legal")} className="mb-0" />
            <div className="flex gap-4 text-sm font-semibold">
              <Link href="/terms" className="text-primary hover:underline">{t("profile.terms")}</Link>
              <Link href="/privacy" className="text-primary hover:underline">{t("profile.privacy")}</Link>
            </div>
            {userData.termsVersion && (
              <p className="text-sm text-muted-foreground">
                {userData.termsAcceptedAt?.toDate
                  ? t("profile.acceptedOn", { version: userData.termsVersion, date: userData.termsAcceptedAt.toDate().toLocaleDateString(intlLocale(), { dateStyle: "medium" }) })
                  : t("profile.accepted", { version: userData.termsVersion })}
              </p>
            )}
          </section>

          <section className="space-y-3 rounded-2xl border border-destructive/30 p-5">
            <h2 className="text-lg font-bold tracking-tight text-destructive">{t("profile.deleteAccount")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("profile.deleteHint")}
            </p>
            <Button onClick={() => setDeleteOpen(true)} variant="outline" className="border-destructive text-destructive hover:bg-destructive hover:text-white">
              {t("profile.deleteAccount")}
            </Button>
          </section>

          <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="text-xl font-bold">{t("profile.deleteTitle")}</DialogTitle>
                <DialogDescription>
                  {t("profile.deleteBody")}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                {blockingProjects.length > 0 && (
                  <div className="space-y-2 rounded-2xl bg-destructive/10 p-4 text-sm">
                    <p className="font-semibold">{t("profile.onlyLeader")}</p>
                    {blockingProjects.map(p => (
                      <Link key={p.id} href={`/projects/${p.id}/manage`} className="block font-semibold text-primary hover:underline">{p.name}</Link>
                    ))}
                  </div>
                )}
                <div className="space-y-2">
                  <label className={label}>{tRich("profile.typeUsername", { username: user?.username || "", code: (chunks: React.ReactNode) => <span className="font-mono">{chunks}</span> })}</label>
                  <Input value={deleteConfirm} onChange={e => setDeleteConfirm(e.target.value)} autoComplete="off" />
                </div>
                {usesPassword && (
                  <div className="space-y-2">
                    <label className={label}>{t("profile.yourPassword")}</label>
                    <Input type="password" value={deletePassword} onChange={e => setDeletePassword(e.target.value)} autoComplete="current-password" />
                  </div>
                )}
                <label className="flex cursor-pointer items-center gap-3 text-sm font-medium">
                  <input type="checkbox" checked={deletePosts} onChange={e => setDeletePosts(e.target.checked)} className="size-4 accent-primary" />
                  {t("profile.deletePosts")}
                </label>
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setDeleteOpen(false)}>{t("common.cancel")}</Button>
                <Button
                  onClick={handleRequestDeletion}
                  disabled={deleting || deleteConfirm.trim().toLowerCase() !== (user?.username || "") || (usesPassword && !deletePassword)}
                  variant="destructive"
                >
                  {deleting ? t("profile.deleting") : usesPassword ? t("profile.deleteMine") : t("profile.deleteGoogle")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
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

