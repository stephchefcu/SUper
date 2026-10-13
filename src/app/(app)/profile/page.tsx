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
import { Shield, Share2, Settings, Bookmark, QrCode, ExternalLink, Pencil } from "lucide-react";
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
import { profileLinkHref } from "@/lib/links";
import { SearchSelect, SearchMultiSelect } from "@/components/search-select";
import { PlaceFields } from "@/components/place-fields";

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
  const [notificationPrefs, setNotificationPrefs] = useState({ eventReminders: true, applicationUpdates: true, collabRequests: true, mentions: true, comments: true });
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
      toast.success("Your account will be deleted in 14 days. You can restore it by signing in before then.");
      await auth.signOut();
      window.location.href = "/";
    } catch (e) {
      const err = e as { code?: string; message?: string; details?: { projects?: { id: string; name: string }[] } };
      if (err.details?.projects?.length) setBlockingProjects(err.details.projects);
      const wrongPassword = err.code === "auth/wrong-password" || err.code === "auth/invalid-credential";
      toast.error(wrongPassword ? "That password is not correct." : errorText(err, "Could not delete your account."));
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
      });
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
        toast.error("Use a password of at least 8 characters.");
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
        country,
        city: country ? city : "",
      });
      // Notification preferences live on the owner-only private doc
      await updateDoc(doc(db, `users/${user.uid}/private/account`), {
        notificationPrefs: {
          ...notificationPrefs,
        }
      });
      await reloadUser();
      toast.success("Settings saved successfully!");
    } catch (e) {
      console.error(e);
      if ((e as { code?: string })?.code === 'auth/requires-recent-login') {
        toast.error("Changing password requires a recent login. Please log out and log back in.");
      } else {
        toast.error(errorText(e, "Couldn't save your settings. Try again in a minute."));
      }
    } finally {
      setSaving(false);
    }
  };

  if (!user) return <div className="text-center py-24 font-bold">Please log in.</div>;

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
        badges={isAdmin && <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold"><Shield className="size-3.5" /> Admin</span>}
        emptyBio={
          <button type="button" onClick={() => setTab("settings")} className="text-left text-white/80 underline-offset-4 hover:text-white hover:underline">
            Add a short bio so others know what you&apos;re into.
          </button>
        }
        stats={[
          { label: ["project", "projects"], value: projects.length },
          { label: ["follower", "followers"], value: userData.followersCount || 0 },
        ]}
        actions={<>
          <Button onClick={() => setTab("settings")} className={HEADER_BUTTON_MAIN}><Pencil data-icon="inline-start" /> Edit profile</Button>
          <Button onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/@${user.username}`); toast.success("Profile link copied"); }} className={HEADER_BUTTON}>
            <Share2 data-icon="inline-start" /> Share
          </Button>
          {externalLinks.map(([key, url]) => (
            <a key={key} href={url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "ghost", className: HEADER_BUTTON })}>
              <ExternalLink data-icon="inline-start" /> {LINK_LABELS[key] || key}
            </a>
          ))}
        </>}
      />

      <ProfileCompletionCard score={completionScore} onAction={() => setTab("settings")} />

      <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="w-full gap-8">
        <TabsList className="w-full justify-start overflow-x-auto no-scrollbar sm:w-auto">
          <TabsTrigger value="overview" className="flex-none">Overview</TabsTrigger>
          <TabsTrigger value="tickets" className="flex-none [&_svg]:hidden sm:[&_svg]:block"><QrCode /> My tickets</TabsTrigger>
          <TabsTrigger value="vault" className="flex-none [&_svg]:hidden sm:[&_svg]:block"><Bookmark /> Private vault</TabsTrigger>
          <TabsTrigger value="settings" className="flex-none [&_svg]:hidden sm:[&_svg]:block"><Settings /> Settings</TabsTrigger>
        </TabsList>

        {/* Overview: what others see, plus your own posts with their review status */}
        <TabsContent value="overview" className="space-y-10 outline-hidden">
          <ProfileDetails profile={userData} />

          <section>
            <SectionTitle title="Projects" />
            {loading ? <ListSkeleton /> : projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">You&apos;re not in any projects yet. <Link href="/projects" className="font-semibold text-primary hover:underline">Find one</Link></p>
            ) : (
              <div className="divide-y divide-border">
                {projects.map(p => <ProjectRow key={p.id} project={p} role={p.role} />)}
              </div>
            )}
          </section>

          <section>
            <SectionTitle title="Your posts" />
            {loading ? <ListSkeleton /> : activityFeed.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing posted yet. <Link href="/community" className="font-semibold text-primary hover:underline">Share something in Community</Link></p>
            ) : (
              <div className="space-y-6">
                {activityFeed.map(post => (
                  <article key={post.id} className="border-l-[3px] border-primary pl-4">
                    <p className="text-xs font-semibold tracking-wide text-primary uppercase">{post.postType || post.type}</p>
                    <p className="mt-1 line-clamp-3 whitespace-pre-line">{post.content || post.title}</p>
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      {post.createdAt?.toDate ? post.createdAt.toDate().toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "Just now"}
                      {post.isQuarantined && !post.isDeleted && <span className="font-semibold text-primary"> · Pending safety review. Only you can see it for now.</span>}
                      {post.isDeleted && <span className="font-semibold"> · Removed by moderators.</span>}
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
            <p className="text-sm text-muted-foreground">No upcoming tickets. <Link href="/events" className="font-semibold text-primary hover:underline">Browse events</Link></p>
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
                        {waitlisted ? (e.waitlistPosition ? `Waitlist #${e.waitlistPosition}` : "Waitlisted") : e.attendeeStatus === "CheckedIn" ? "Checked in" : "Registered"}
                      </p>
                    </div>
                    <Link href={`/events/${e.id}`} className={buttonVariants({ variant: waitlisted ? "outline" : "default", size: "sm", className: "shrink-0" })}>
                      {waitlisted ? "View event" : <><QrCode data-icon="inline-start" /> Ticket</>}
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
              <p className="font-semibold">Your private vault is empty</p>
              <p className="max-w-md text-sm text-muted-foreground">
                Reports you save from <Link href="/mindspark" className="font-semibold text-primary hover:underline">MindSpark</Link> appear here. Only you can see them.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {reports.map(r => (
                <article key={r.id} className="space-y-1.5 py-4 first:pt-0">
                  <div className="flex items-start justify-between gap-4">
                    <h3 className="font-semibold leading-snug">{stripMarkdown(r.generatedTitle || "MindSpark report")}</h3>
                    <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary capitalize">{r.aiPersona}Spark</span>
                  </div>
                  <p className="line-clamp-3 text-sm text-muted-foreground">{stripMarkdown(r.theVerdict)}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.createdAt?.toDate ? r.createdAt.toDate().toLocaleDateString([], { dateStyle: "medium" }) : "Just now"}
                  </p>
                </article>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Settings: sections separated by space, one Save at the end */}
        <TabsContent value="settings" className="space-y-10 outline-hidden">
          <section className="space-y-4">
            <SectionTitle title="Personal details" className="mb-0" />
            <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
              <div className="space-y-2">
                <label className={label}>Profile picture</label>
                <ImageUpload value={avatarUrl} onChange={setAvatarUrl} aspectRatio="1:1" />
              </div>
              <div className="min-w-0 flex-1 space-y-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className={label}>Display name</label>
                    <Input value={displayName} onChange={e=>setDisplayName(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <label className={label}>Username</label>
                    <Input value={user.username || ""} disabled className="cursor-not-allowed opacity-60" />
                  </div>
                </div>
                <div className="space-y-2">
                  <label className={label}>Bio</label>
                  <Textarea value={bio} onChange={e=>setBio(e.target.value)} placeholder="Aspiring software engineer…" className="min-h-[100px] resize-none" />
                </div>
              </div>
            </div>
          </section>

          <section className="space-y-4">
            <div>
              <SectionTitle title="Where you live" className="mb-0" />
              <p className="mt-1 text-sm text-muted-foreground">Only you can see this. Events near you show first.</p>
            </div>
            <PlaceFields idPrefix="profile" country={country} city={city} onCountry={setCountry} onCity={setCity} />
          </section>

          <section className="space-y-4">
            <SectionTitle title="Studies and skills" className="mb-0" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor="profile-major" className={label}>Intended major</label>
                <SearchSelect id="profile-major" value={intendedMajor === "none" ? "" : intendedMajor} onChange={setIntendedMajor}
                  options={settings.majors} placeholder="Type to search, or leave empty if undecided" />
              </div>
              <div className="space-y-2">
                <label htmlFor="profile-university" className={label}>Dream university</label>
                <SearchSelect id="profile-university" value={dreamUni === "none" ? "" : dreamUni} onChange={setDreamUni}
                  options={settings.universities} placeholder="Type to search, or leave empty if undecided" />
              </div>
              <div className="space-y-2 md:col-span-2">
                <label htmlFor="profile-skills" className={label}>Skills</label>
                <SearchMultiSelect id="profile-skills" values={skills} onChange={setSkills} options={settings.skills}
                  max={30} allowCustom placeholder={skills.length ? "Add another" : "Type a skill, e.g. Python"} />
              </div>
              <div className="space-y-2">
                <label className={label}>Languages</label>
                <Input value={languagesStr} onChange={e=>setLanguagesStr(e.target.value)} placeholder="English, Uzbek" />
                <p className="text-xs text-muted-foreground">Separate them with commas.</p>
              </div>
            </div>
          </section>

          <section className="space-y-4">
            <div>
              <SectionTitle title="Links" className="mb-1" />
              <p className="text-sm text-muted-foreground">How students reach you after you accept them on a “Looking for” post. A full link or just your handle.</p>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {([
                ["telegram", "Telegram", "@username"],
                ["instagram", "Instagram", "@username"],
                ["linkedin", "LinkedIn", "https://linkedin.com/in/..."],
                ["github", "GitHub", "username"],
              ] as const).map(([key, name, placeholder]) => (
                <div key={key} className="space-y-2">
                  <label className={label}>{name}</label>
                  <Input value={links[key]} onChange={e => setLinks(l => ({ ...l, [key]: e.target.value }))} placeholder={placeholder} />
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-4">
            <SectionTitle title="Notifications" className="mb-0" />
            <div className="divide-y divide-border">
              {([
                ["eventReminders", "Event reminders", "24 hours and 1 hour before events you registered for."],
                ["applicationUpdates", "Application updates", "When a project accepts or declines your role application."],
                ["collabRequests", "Applications to your posts", "When someone applies to one of your “Looking for” posts."],
                ["mentions", "Mentions", "When someone @mentions you in a post or comment."],
                ["comments", "Comments and replies", "When someone comments on your post or replies to your comment."],
              ] as const).map(([key, name, hint]) => (
                <div key={key} className="flex items-center justify-between gap-4 py-3 first:pt-0">
                  <div>
                    <p className="text-sm font-semibold">{name}</p>
                    <p className="text-sm text-muted-foreground">{hint}</p>
                  </div>
                  <Switch checked={notificationPrefs[key]} onCheckedChange={(v) => setNotificationPrefs(p => ({ ...p, [key]: !!v }))} />
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-4">
            <SectionTitle title="Password" className="mb-0" />
            <div className="max-w-md space-y-2">
              <Input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="New password (at least 8 characters)" aria-label="New password" />
              <p className="text-xs text-muted-foreground">Leave it empty to keep your password. Only for email sign-in.</p>
            </div>
          </section>

          <div className="sticky bottom-20 z-10 flex justify-end md:bottom-4">
            <Button size="lg" onClick={handleSave} disabled={saving} className="px-10 shadow-lg shadow-primary/20">
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>

          <section className="space-y-2">
            <SectionTitle title="Legal" className="mb-0" />
            <div className="flex gap-4 text-sm font-semibold">
              <Link href="/terms" className="text-primary hover:underline">Terms of Service</Link>
              <Link href="/privacy" className="text-primary hover:underline">Privacy Policy</Link>
            </div>
            {userData.termsVersion && (
              <p className="text-sm text-muted-foreground">
                You accepted version {userData.termsVersion}
                {userData.termsAcceptedAt?.toDate ? ` on ${userData.termsAcceptedAt.toDate().toLocaleDateString([], { dateStyle: "medium" })}` : ""}.
              </p>
            )}
          </section>

          <section className="space-y-3 rounded-2xl border border-destructive/30 p-5">
            <h2 className="text-lg font-bold tracking-tight text-destructive">Delete account</h2>
            <p className="text-sm text-muted-foreground">
              Deleting your account hides your profile right away and removes your data after 14 days.
              You can change your mind by signing in during that time.
            </p>
            <Button onClick={() => setDeleteOpen(true)} variant="outline" className="border-destructive text-destructive hover:bg-destructive hover:text-white">
              Delete account
            </Button>
          </section>

          <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="text-xl font-bold">Delete your account?</DialogTitle>
                <DialogDescription>
                  Your registrations are cancelled now and your data is removed after 14 days.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                {blockingProjects.length > 0 && (
                  <div className="space-y-2 rounded-2xl bg-destructive/10 p-4 text-sm">
                    <p className="font-semibold">You are the only Leader of these projects. Transfer leadership or archive them first:</p>
                    {blockingProjects.map(p => (
                      <Link key={p.id} href={`/projects/${p.id}/manage`} className="block font-semibold text-primary hover:underline">{p.name}</Link>
                    ))}
                  </div>
                )}
                <div className="space-y-2">
                  <label className={label}>Type your username (<span className="font-mono">{user?.username}</span>) to confirm</label>
                  <Input value={deleteConfirm} onChange={e => setDeleteConfirm(e.target.value)} autoComplete="off" />
                </div>
                {usesPassword && (
                  <div className="space-y-2">
                    <label className={label}>Your password</label>
                    <Input type="password" value={deletePassword} onChange={e => setDeletePassword(e.target.value)} autoComplete="current-password" />
                  </div>
                )}
                <label className="flex cursor-pointer items-center gap-3 text-sm font-medium">
                  <input type="checkbox" checked={deletePosts} onChange={e => setDeletePosts(e.target.checked)} className="size-4 accent-primary" />
                  Also delete my posts and comments
                </label>
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setDeleteOpen(false)}>Cancel</Button>
                <Button
                  onClick={handleRequestDeletion}
                  disabled={deleting || deleteConfirm.trim().toLowerCase() !== (user?.username || "") || (usesPassword && !deletePassword)}
                  variant="destructive"
                >
                  {deleting ? "Deleting…" : usesPassword ? "Delete my account" : "Confirm with Google & delete"}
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

const LINK_LABELS: Record<string, string> = { linkedin: "LinkedIn", github: "GitHub", instagram: "Instagram", telegram: "Telegram" };
