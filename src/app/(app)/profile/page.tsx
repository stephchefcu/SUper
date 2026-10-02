"use client";

import { useState, useEffect, useMemo } from "react";
import { useAuth } from "@/components/auth-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { ProfileCompletionCard } from "@/components/profile-completion";
import { ProjectTile } from "@/components/project-tile";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useSettings } from "@/lib/useSettings";
import { Shield, GraduationCap, Share2, Settings, Bookmark, QrCode, FileText, ExternalLink, Activity } from "lucide-react";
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
import { StorageImage } from "@/components/storage-image";
import { stripMarkdown } from "@/lib/text";
import { errorText } from "@/lib/errors";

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
  const [skillsStr, setSkillsStr] = useState("");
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
      setSkillsStr((userData.skills || []).join(", "));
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
        const evDoc = await getDoc(eventRef);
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
        skills: skillsStr.split(",").map(s => s.trim()).filter(Boolean),
        languages: languagesStr.split(",").map(s => s.trim()).filter(Boolean),
        externalLinks: links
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

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <ProfileCompletionCard score={completionScore} onAction={() => setTab("settings")} />

      {/* 1. Profile hero */}
      <div className="flex flex-col items-center gap-6 rounded-3xl border border-border bg-card p-6 md:flex-row md:items-start md:p-8">
        <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 md:size-32">
          {heroAvatar ? (
            <StorageImage src={heroAvatar} alt="" size={128} priority />
          ) : (
            <span className="text-5xl font-bold text-primary">{displayName.charAt(0).toUpperCase()}</span>
          )}
        </div>

        <div className="w-full min-w-0 flex-1 space-y-4 text-center md:text-left">
          <div>
            <div className="flex flex-wrap items-center justify-center gap-2 md:justify-start">
              <h1 className="text-3xl font-bold tracking-tight md:text-4xl">{displayName}</h1>
              {isAdmin && <Badge variant="secondary"><Shield data-icon="inline-start" /> Admin</Badge>}
              {userData.isAvailableForProjects !== false && <Badge className="bg-success/10 text-success">Open to projects</Badge>}
            </div>
            <p className="mt-1 text-muted-foreground">@{user.username}</p>
          </div>

          {userData.bio ? (
            <p className="max-w-xl text-foreground/80 md:text-left">{userData.bio}</p>
          ) : (
            <button type="button" onClick={() => setTab("settings")} className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              Add a short bio so others know what you&apos;re into.
            </button>
          )}

          {(userData.intendedMajor || userData.dreamUniversity || userData.skills?.length || userData.languages?.length) ? (
            <div className="flex flex-wrap items-center justify-center gap-2 md:justify-start">
              {userData.intendedMajor && <Badge variant="secondary"><GraduationCap data-icon="inline-start" /> {userData.intendedMajor}</Badge>}
              {userData.dreamUniversity && <Badge variant="secondary">Dream: {userData.dreamUniversity}</Badge>}
              {userData.skills?.map((s: string) => <Badge key={s} variant="outline">{s}</Badge>)}
              {userData.languages?.map((s: string) => <Badge key={s} variant="outline">{s}</Badge>)}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1 md:justify-start">
            <Button size="sm" onClick={() => setTab("settings")}>Edit profile</Button>
            <Button variant="outline" size="sm" onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/@${user.username}`); toast.success("Profile link copied"); }}>
              <Share2 data-icon="inline-start" /> Share
            </Button>
            {Object.entries(userData.externalLinks || {}).filter(([, url]) => !!url).map(([key, url]) => (
              <a key={key} href={String(url)} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "ghost", size: "sm" })}>
                <ExternalLink data-icon="inline-start" /> {LINK_LABELS[key] || key}
              </a>
            ))}
          </div>
        </div>
      </div>

      {/* 2. Tab Navigation Area */}
      <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="w-full gap-6">
        <TabsList className="flex h-auto! w-full snap-x justify-start gap-2 overflow-x-auto bg-transparent p-0 no-scrollbar">
          <TabsTrigger value="overview" className="h-9 flex-none snap-start rounded-full border border-border bg-background px-4 hover:bg-muted data-active:border-primary data-active:bg-primary data-active:text-primary-foreground data-active:shadow-none">
            Overview
          </TabsTrigger>
          <TabsTrigger value="tickets" className="h-9 flex-none snap-start rounded-full border border-border bg-background px-4 hover:bg-muted data-active:border-primary data-active:bg-primary data-active:text-primary-foreground data-active:shadow-none">
            <QrCode /> My tickets
          </TabsTrigger>
          <TabsTrigger value="vault" className="h-9 flex-none snap-start rounded-full border border-border bg-background px-4 hover:bg-muted data-active:border-primary data-active:bg-primary data-active:text-primary-foreground data-active:shadow-none">
            <Bookmark /> Private Vault
          </TabsTrigger>
          <TabsTrigger value="settings" className="h-9 flex-none snap-start rounded-full border border-border bg-background px-4 hover:bg-muted data-active:border-primary data-active:bg-primary data-active:text-primary-foreground data-active:shadow-none">
            <Settings /> Settings
          </TabsTrigger>
        </TabsList>

        {/* Tab A: Overview */}
        <TabsContent value="overview" className="space-y-8 outline-hidden">
          <section>
            <h2 className="mb-4 text-xl font-bold tracking-tight">Projects I lead</h2>
            {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : ledProjects.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-8 text-center">
                <p className="text-sm text-muted-foreground">You aren&apos;t leading any projects yet.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {ledProjects.map(p => <ProjectCard key={p.id} p={p} />)}
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-4 text-xl font-bold tracking-tight">Projects I joined</h2>
            {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : joinedProjects.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-8 text-center">
                <p className="text-sm text-muted-foreground">You haven&apos;t joined any projects yet.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {joinedProjects.map(p => <ProjectCard key={p.id} p={p} />)}
              </div>
            )}
          </section>

          <section>
            <h2 className="text-xl font-bold mb-4 flex items-center"><Activity className="w-5 h-5 mr-2" /> Activity feed</h2>
            <div className="space-y-4">
               {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : activityFeed.length === 0 ? (
                <div className="bg-white border border-border rounded-3xl p-8 text-center">
                  <p className="text-muted-foreground font-bold">No recent activity.</p>
                </div>
              ) : activityFeed.map(post => (
                 <div key={post.id} className="bg-white border border-border p-4 rounded-3xl flex items-start gap-4">
                    <div className="w-10 h-10 rounded-full bg-secondary shrink-0"></div>
                    <div>
                      <p className="text-sm font-medium"><span className="font-bold">You</span> posted a <span className="font-bold text-primary">{post.postType || post.type}</span>.</p>
                      <p className="text-muted-foreground text-sm mt-1">&ldquo;{post.content || post.title}&rdquo;</p>
                      {post.isQuarantined && !post.isDeleted && (
                        <p className="text-xs font-bold text-primary mt-2">Pending safety review. Only you can see this post for now.</p>
                      )}
                      {post.isDeleted && (
                        <p className="text-xs font-bold text-muted-foreground mt-2">Removed by moderators.</p>
                      )}
                    </div>
                 </div>
              ))}
            </div>
          </section>
        </TabsContent>

        {/* Tab B: My Tickets */}
        <TabsContent value="tickets" className="outline-hidden space-y-4">
          {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : myEvents.length === 0 ? (
            <div className="bg-white border border-border rounded-3xl p-8 text-center">
              <p className="text-muted-foreground font-bold">You have no upcoming tickets.</p>
            </div>
          ) : (
            myEvents.map(e => (
              <div key={e.id} className="bg-white p-6 rounded-3xl border border-border flex flex-col md:flex-row gap-6 justify-between items-center hover:border-primary transition-colors">
                <div>
                  <Badge variant="outline" className="mb-2 font-bold text-primary border-primary/20 bg-primary/10">
                    {e.attendeeStatus === "Waitlisted" ? (e.waitlistPosition ? `Waitlist #${e.waitlistPosition}` : "Waitlisted")
                      : e.attendeeStatus === "CheckedIn" ? "Checked in" : "Confirmed"}
                  </Badge>
                  <h3 className="font-bold text-xl">{e.title}</h3>
                  <p className="text-muted-foreground font-medium mt-1">{e.location}</p>
                </div>
                <Link href={`/events/${e.id}`}>
                  <Button className="w-full shrink-0 md:w-auto">
                    <QrCode className="w-5 h-5 mr-2" /> {e.attendeeStatus === "Waitlisted" ? "View event" : "View ticket"}
                  </Button>
                </Link>
              </div>
            ))
          )}
        </TabsContent>

        {/* Tab C: Private Vault */}
        <TabsContent value="vault" className="outline-hidden space-y-6">
          {reports.length === 0 ? (
            <div className="bg-secondary/50 rounded-3xl p-8 text-center border border-border border-dashed">
               <FileText className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
               <h3 className="font-bold text-xl">Your Private Vault is empty</h3>
               <p className="text-muted-foreground mt-2 max-w-md mx-auto">Saved MindSpark AI Reports and bookmarked Collabs will appear here.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {reports.map(r => (
                <div key={r.id} className="bg-white p-6 rounded-3xl border border-border space-y-3 shadow-xs hover:border-primary transition-colors cursor-pointer btn-spring">
                  <div className="flex justify-between items-start">
                    <h4 className="font-bold text-lg leading-tight pr-4">{stripMarkdown(r.generatedTitle || "MindSpark Report")}</h4>
                    <span className="text-xs font-bold text-primary bg-primary/10 px-2 py-1 rounded-md capitalize shrink-0">{r.aiPersona}Spark</span>
                  </div>
                  <p className="text-sm font-medium text-muted-foreground line-clamp-3">{stripMarkdown(r.theVerdict)}</p>
                  <p className="text-xs font-bold text-muted-foreground mt-2">
                    {r.createdAt?.toDate ? r.createdAt.toDate().toLocaleDateString([], { dateStyle: "medium" }) : "Just now"}
                  </p>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Tab D: Settings */}
        <TabsContent value="settings" className="outline-hidden bg-white p-8 rounded-3xl border border-border space-y-8">

          <section className="space-y-4">
            <h3 className="font-bold text-xl border-b border-border pb-4">Account & security</h3>

            <div className="flex flex-col md:flex-row gap-8 items-start">
              <div className="space-y-2">
                <label className="text-sm font-bold">Profile picture</label>
                <ImageUpload value={avatarUrl} onChange={setAvatarUrl} aspectRatio="1:1" />
              </div>

              <div className="flex-1 space-y-6 w-full">
                <div className="space-y-2">
                  <label className="text-sm font-bold">Change password</label>
                  <Input
                    type="password"
                    value={newPassword}
                    onChange={e=>setNewPassword(e.target.value)}
                    placeholder="Enter new password to chang…"
                    className="rounded-full"
                  />
                  <p className="text-xs text-muted-foreground font-medium pl-2">Leave blank if you don&apos;t want to change your password. Note: Only applies to email/password logins.</p>
                </div>

                <div className="bg-secondary/30 p-4 rounded-2xl border border-border space-y-3">
                  <h4 className="font-bold text-sm">Notifications</h4>
                  {([
                    ["eventReminders", "Event reminders", "24 hours and 1 hour before events you registered for."],
                    ["applicationUpdates", "Application updates", "When a project accepts or declines your role application."],
                    ["collabRequests", "Collab requests", "When someone applies to one of your Collabs."],
                    ["mentions", "Mentions", "When someone @mentions you in a post or comment."],
                    ["comments", "Comments and replies", "When someone comments on your post or replies to your comment."],
                  ] as const).map(([key, label, hint]) => (
                    <div key={key} className="flex items-center justify-between gap-4">
                      <div>
                        <p className="font-semibold text-sm">{label}</p>
                        <p className="text-xs text-muted-foreground font-medium">{hint}</p>
                      </div>
                      <Switch checked={notificationPrefs[key]} onCheckedChange={(v) => setNotificationPrefs(p => ({ ...p, [key]: !!v }))} />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="space-y-4">
            <h3 className="font-bold text-xl border-b border-border pb-4">Personal details</h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <label className="text-sm font-bold">Display name</label>
                <Input value={displayName} onChange={e=>setDisplayName(e.target.value)} />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold">Username</label>
                <Input value={user.username || ""} disabled className="opacity-50 cursor-not-allowed" />
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-bold">Bio</label>
              <Textarea value={bio} onChange={e=>setBio(e.target.value)} placeholder="Aspiring software enginee…" className="p-4 min-h-[100px] resize-none" />
            </div>
          </section>

          <section className="space-y-4">
            <h3 className="font-bold text-xl border-b border-border pb-4">Academics & skills</h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <label className="text-sm font-bold">Intended major</label>
                <Select value={intendedMajor} onValueChange={val => setIntendedMajor(val ?? "")}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select major" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Undecided / None</SelectItem>
                    {settings.majors.map(m => (
                      <SelectItem key={m} value={m}>{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold">Dream university</label>
                <Select value={dreamUni} onValueChange={val => setDreamUni(val ?? "")}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select university" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Undecided / None</SelectItem>
                    {settings.universities.map(u => (
                      <SelectItem key={u} value={u}>{u}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold">Skills (comma separated)</label>
                <Input value={skillsStr} onChange={e=>setSkillsStr(e.target.value)} placeholder="Python, React, UI Design" />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold">Languages (comma separated)</label>
                <Input value={languagesStr} onChange={e=>setLanguagesStr(e.target.value)} placeholder="English, Spanish" />
              </div>
            </div>
          </section>

          <section className="space-y-4">
            <h3 className="font-bold text-xl border-b border-border pb-4">Links</h3>
            <p className="text-sm text-muted-foreground">How students reach you after a Collab is accepted. A full link or just your handle.</p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {([
                ["telegram", "Telegram", "@username"],
                ["instagram", "Instagram", "@username"],
                ["linkedin", "LinkedIn", "https://linkedin.com/in/..."],
                ["github", "GitHub", "username"],
              ] as const).map(([key, label, placeholder]) => (
                <div key={key} className="space-y-2">
                  <label className="text-sm font-bold">{label}</label>
                  <Input value={links[key]} onChange={e => setLinks(l => ({ ...l, [key]: e.target.value }))} placeholder={placeholder} />
                </div>
              ))}
            </div>
          </section>

          <div className="flex justify-end pt-4">
            <Button size="lg" onClick={handleSave} disabled={saving} className="px-10">
              {saving ? "Saving…" : "Save settings"}
            </Button>
          </div>

          <section className="space-y-3">
            <h3 className="font-bold text-xl border-b border-border pb-4">Legal</h3>
            <div className="flex gap-4 text-sm font-bold">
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

          <section className="space-y-4 border border-destructive/30 rounded-3xl p-6">
            <h3 className="font-bold text-xl text-destructive">Danger zone</h3>
            <p className="text-sm text-muted-foreground">
              Deleting your account hides your profile right away and removes your data after 14 days.
              You can change your mind by signing in during that time.
            </p>
            <Button onClick={() => setDeleteOpen(true)} variant="outline" className="border-destructive text-destructive hover:bg-destructive hover:text-white">
              Delete Account
            </Button>
          </section>

          <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
            <DialogContent className="sm:max-w-md rounded-3xl">
              <DialogHeader>
                <DialogTitle className="text-xl font-bold">Delete your account?</DialogTitle>
                <DialogDescription>
                  Your registrations are cancelled now and your data is removed after 14 days.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                {blockingProjects.length > 0 && (
                  <div className="rounded-2xl bg-destructive/10 p-4 text-sm space-y-2">
                    <p className="font-bold">You are the only Leader of these projects. Transfer leadership or archive them first:</p>
                    {blockingProjects.map(p => (
                      <Link key={p.id} href={`/projects/${p.id}/manage`} className="block font-bold text-primary hover:underline">{p.name}</Link>
                    ))}
                  </div>
                )}
                <div className="space-y-2">
                  <label className="text-sm font-bold">Type your username (<span className="font-mono">{user?.username}</span>) to confirm</label>
                  <Input value={deleteConfirm} onChange={e => setDeleteConfirm(e.target.value)} autoComplete="off" />
                </div>
                {usesPassword && (
                  <div className="space-y-2">
                    <label className="text-sm font-bold">Your password</label>
                    <Input type="password" value={deletePassword} onChange={e => setDeletePassword(e.target.value)} autoComplete="current-password" />
                  </div>
                )}
                <label className="flex items-center gap-3 text-sm font-medium cursor-pointer">
                  <input type="checkbox" checked={deletePosts} onChange={e => setDeletePosts(e.target.checked)} className="h-4 w-4 accent-primary" />
                  Also delete my posts and comments
                </label>
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setDeleteOpen(false)}>Cancel</Button>
                <Button
                  onClick={handleRequestDeletion}
                  disabled={deleting || deleteConfirm.trim().toLowerCase() !== (user?.username || "") || (usesPassword && !deletePassword)}
                  className="bg-destructive text-white hover:bg-destructive/90"
                >
                  {deleting ? "Deletin…" : usesPassword ? "Delete my account" : "Confirm with Google & delete"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ProjectCard({ p }: { p: GenericDoc }) {
  return <ProjectTile project={p} />;
}

const LINK_LABELS: Record<string, string> = { linkedin: "LinkedIn", github: "GitHub", instagram: "Instagram", telegram: "Telegram" };
