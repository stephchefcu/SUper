"use client";

import { useState, useEffect } from "react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useSettings } from "@/lib/useSettings";
import { Shield, Sparkles, Globe, Share2, Settings, Bookmark, QrCode, FileText, CheckCircle2, ChevronRight, X, ExternalLink, Activity } from "lucide-react";
import Link from "next/link";
import { db, auth } from "@/lib/firebase";
import { updatePassword, updateProfile, reauthenticateWithCredential, reauthenticateWithPopup, EmailAuthProvider, GoogleAuthProvider } from "firebase/auth";
import { collection, query, where, getDocs, doc, updateDoc, orderBy, limit as dbLimit, collectionGroup, getDoc } from "firebase/firestore";

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { getWaitlistPositions } from "@/lib/events";

import { ImageUpload } from "@/components/image-upload";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";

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
  // notificationPrefs in /private/account; the server skips a notification type that is turned off
  const [notificationPrefs, setNotificationPrefs] = useState({ eventReminders: true, applicationUpdates: true, collabRequests: true, mentions: true });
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
      toast.error(wrongPassword ? "That password is not correct." : err.message || "Could not delete your account.");
    } finally {
      setDeleting(false);
    }
  };

  
  // Profile Completion logic
  const userData = user?.userData || {};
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
      });
    }
  }, [user, userData]);

  useEffect(() => {
    async function fetchData() {
      if (!user) return;
      try {
        // Fetch Projects I Lead & Joined
        const membershipsQ = query(collectionGroup(db, 'members'), where('userId', '==', user.uid));
        const membershipsSnap = await getDocs(membershipsQ);
        
        const led: GenericDoc[] = [];
        const joined: GenericDoc[] = [];

        const projectPromises = membershipsSnap.docs.map(async (docSnap) => {
          const projectRef = docSnap.ref.parent.parent;
          if (projectRef) {
             const projDoc = await getDoc(projectRef);
             if (projDoc.exists()) {
               const pData = { id: projDoc.id, ...projDoc.data() };
               if (docSnap.data().role === 'Leader') {
                 led.push(pData);
               } else {
                 joined.push(pData);
               }
             }
          }
        });
        await Promise.all(projectPromises);
        
        setLedProjects(led);
        setJoinedProjects(joined);

        // Fetch Events
        const attendeesQ = query(collectionGroup(db, 'attendees'), where('userId', '==', user.uid));
        const attendeesSnap = await getDocs(attendeesQ);
        
        // Upcoming tickets only (not ended, not cancelled), with the attendee status
        const myEventsList: GenericDoc[] = [];
        const eventPromises = attendeesSnap.docs.map(async (docSnap) => {
          const eventRef = docSnap.ref.parent.parent;
          if (eventRef) {
             const evDoc = await getDoc(eventRef);
             const ev = evDoc.data();
             const ended = (ev?.endDateTime?.toMillis?.() ?? 0) < Date.now();
             if (ev && !ended && ev.status !== "Cancelled") {
                myEventsList.push({ id: evDoc.id, ...ev, attendeeStatus: docSnap.data().status });
             }
          }
        });
        await Promise.all(eventPromises);
        myEventsList.sort((a, b) => (a.startDateTime?.toMillis?.() ?? 0) - (b.startDateTime?.toMillis?.() ?? 0));
        const waitlisted = myEventsList.filter(e => e.attendeeStatus === "Waitlisted").map(e => e.id);
        const positions = await getWaitlistPositions(waitlisted).catch(() => ({} as Record<string, number>));
        setMyEvents(myEventsList.map(e => ({ ...e, waitlistPosition: positions[e.id] })));

        // Fetch Activity Feed (Moments)
        const actQ = query(collection(db, "posts"), where("authorId", "==", user.uid), orderBy("createdAt", "desc"), dbLimit(5));
        const actSnap = await getDocs(actQ);
        setActivityFeed(actSnap.docs.map(d => ({ id: d.id, ...d.data() })));

        // Fetch Reports
        const rQ = query(collection(db, "mindspark_reports"), where("userId", "==", user.uid), orderBy("createdAt", "desc"), dbLimit(20));
        const rSnap = await getDocs(rQ);
        setReports(rSnap.docs.map(d => ({ id: d.id, ...d.data() })));

      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [user, userData]);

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
    } catch (e: any) {
      console.error(e);
      if (e.code === 'auth/requires-recent-login') {
        toast.error("Changing password requires a recent login. Please log out and log back in.");
      } else {
        toast.error("Failed to save settings: " + e.message);
      }
    } finally {
      setSaving(false);
    }
  };

  if (!user) return <div className="text-center py-24 font-bold">Please log in.</div>;

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-24">
      {/* Profile Completion Bar */}
      {completionScore < 100 && (
        <div className="bg-primary/10 border border-primary/20 p-4 rounded-3xl flex flex-col md:flex-row items-center gap-4 justify-between">
          <div className="flex-1 w-full space-y-2">
            <div className="flex justify-between text-sm font-bold text-primary">
              <span>Profile Completion</span>
              <span>{completionScore}%</span>
            </div>
            <div className="w-full h-3 bg-primary/20 rounded-full overflow-hidden">
              <div className="h-full bg-primary transition-all duration-1000" style={{ width: `${completionScore}%` }} />
            </div>
            <p className="text-xs text-muted-foreground font-medium">Complete your profile to unlock Collab Applications!</p>
          </div>
          <Button variant="outline" className="rounded-2xl shrink-0 font-bold text-primary border-primary hover:bg-primary/10" onClick={() => {
            const tabsTrigger = document.querySelector('[value="settings"]') as HTMLElement;
            if (tabsTrigger) tabsTrigger.click();
          }}>
            Complete Profile
          </Button>
        </div>
      )}

      {/* 1. Profile Hero Section */}
      <div className="bg-white rounded-[2rem] border border-border p-6 md:p-10 flex flex-col md:flex-row gap-8 items-center md:items-start relative overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-64 bg-primary/5 rounded-full blur-3xl -translate-y-1/2 translate-x-1/3" />
        
        {/* Avatar */}
        <div className="w-32 h-32 md:w-40 md:h-40 rounded-full bg-secondary border-4 border-white shrink-0 flex items-center justify-center relative z-10 overflow-hidden">
          {user.photoURL ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={user.photoURL} alt="Avatar" className="w-full h-full object-cover" />
          ) : (
            <span className="text-6xl font-black text-muted-foreground">{displayName.charAt(0).toUpperCase()}</span>
          )}
          {userData.role === 'admin' || userData.role === 'SuperAdmin' ? (
            <div className="absolute -bottom-2 -right-2 bg-foreground text-background p-2 rounded-full z-20">
              <Shield className="w-6 h-6" />
            </div>
          ) : null}
        </div>

        {/* Info */}
        <div className="flex-1 text-center md:text-left z-10 w-full space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-3xl md:text-4xl font-black tracking-tight flex items-center justify-center md:justify-start gap-2">
                {displayName}
                {userData.isAvailableForProjects !== false && (
                  <Badge className="bg-green-500/10 text-green-600 hover:bg-green-500/20 border-0 rounded-2xl text-xs font-bold px-2 py-0.5">Available for Projects</Badge>
                )}
              </h1>
              <p className="text-muted-foreground font-bold text-lg mt-1">@{user.username}</p>
            </div>
          </div>

          <p className="text-foreground/80 font-medium max-w-xl text-left">
            {userData.bio || "Passionate student builder. I haven't written a bio yet, but I'm probably working on something cool."}
          </p>

          <div className="flex flex-wrap items-center justify-center md:justify-start gap-2">
            {userData.intendedMajor && <Badge variant="secondary" className="bg-secondary hover:bg-secondary border-0 font-medium"><Globe className="w-3 h-3 mr-1"/> {userData.intendedMajor}</Badge>}
            {userData.dreamUniversity && <Badge variant="secondary" className="bg-secondary hover:bg-secondary border-0 font-medium">Dream: {userData.dreamUniversity}</Badge>}
            {userData.skills?.map((s: string) => <Badge key={s} variant="outline" className="border-border font-medium">{s}</Badge>)}
            {userData.languages?.map((s: string) => <Badge key={s} variant="outline" className="border-border font-medium text-primary">{s}</Badge>)}
          </div>

          <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 pt-2">
            {userData.externalLinks?.linkedin && (
               <Link href={userData.externalLinks.linkedin} target="_blank">
                 <Button variant="outline" size="sm" className="rounded-2xl font-bold btn-spring"><ExternalLink className="w-4 h-4 mr-2"/> LinkedIn</Button>
               </Link>
            )}
            <Button variant="outline" size="sm" className="rounded-2xl font-bold btn-spring" onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/@${user.username}`); toast.success("Profile link copied!"); }}><Share2 className="w-4 h-4 mr-2" /> Share Profile</Button>
            <Button size="sm" className="rounded-2xl font-bold btn-spring bg-foreground text-background" onClick={() => {
              const tabsTrigger = document.querySelector('[value="settings"]') as HTMLElement;
              if (tabsTrigger) tabsTrigger.click();
            }}>
              Edit Profile
            </Button>
          </div>
        </div>
      </div>

      {/* 2. Tab Navigation Area */}
      <Tabs defaultValue="overview" className="w-full">
        <TabsList className="bg-transparent border-0 h-auto p-0 flex gap-2 overflow-x-auto pb-2 snap-x mb-6">
          <TabsTrigger value="overview" className="snap-start rounded-2xl px-6 py-2.5 font-bold border border-border bg-white data-[state=active]:bg-foreground data-[state=active]:text-background transition-colors shrink-0">
            Overview
          </TabsTrigger>
          <TabsTrigger value="tickets" className="snap-start rounded-2xl px-6 py-2.5 font-bold border border-border bg-white data-[state=active]:bg-foreground data-[state=active]:text-background transition-colors shrink-0">
            <QrCode className="w-4 h-4 mr-2" /> My Tickets
          </TabsTrigger>
          <TabsTrigger value="vault" className="snap-start rounded-2xl px-6 py-2.5 font-bold border border-border bg-white data-[state=active]:bg-foreground data-[state=active]:text-background transition-colors shrink-0">
            <Bookmark className="w-4 h-4 mr-2" /> Private Vault
          </TabsTrigger>
          <TabsTrigger value="settings" className="snap-start rounded-2xl px-6 py-2.5 font-bold border border-border bg-white data-[state=active]:bg-foreground data-[state=active]:text-background transition-colors shrink-0">
            <Settings className="w-4 h-4 mr-2" /> Settings
          </TabsTrigger>
        </TabsList>

        {/* Tab A: Overview */}
        <TabsContent value="overview" className="space-y-8 outline-none">
          <section>
            <h2 className="text-xl font-bold mb-4">Projects I Lead</h2>
            {loading ? <p className="text-muted-foreground font-bold">Loading...</p> : ledProjects.length === 0 ? (
              <div className="bg-white border border-border rounded-3xl p-8 text-center">
                <p className="text-muted-foreground font-bold">You aren't leading any projects yet.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {ledProjects.map(p => <ProjectCard key={p.id} p={p} />)}
              </div>
            )}
          </section>
          
          <section>
            <h2 className="text-xl font-bold mb-4">Projects I Joined</h2>
            {loading ? <p className="text-muted-foreground font-bold">Loading...</p> : joinedProjects.length === 0 ? (
              <div className="bg-white border border-border rounded-3xl p-8 text-center">
                <p className="text-muted-foreground font-bold">You haven't joined any projects yet.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {joinedProjects.map(p => <ProjectCard key={p.id} p={p} />)}
              </div>
            )}
          </section>

          <section>
            <h2 className="text-xl font-bold mb-4 flex items-center"><Activity className="w-5 h-5 mr-2" /> Activity Feed</h2>
            <div className="space-y-4">
               {loading ? <p className="text-muted-foreground font-bold">Loading...</p> : activityFeed.length === 0 ? (
                <div className="bg-white border border-border rounded-3xl p-8 text-center">
                  <p className="text-muted-foreground font-bold">No recent activity.</p>
                </div>
              ) : activityFeed.map(post => (
                 <div key={post.id} className="bg-white border border-border p-4 rounded-3xl flex items-start gap-4">
                    <div className="w-10 h-10 rounded-full bg-secondary shrink-0"></div>
                    <div>
                      <p className="text-sm font-medium"><span className="font-bold">You</span> posted a <span className="font-bold text-primary">{post.postType || post.type}</span>.</p>
                      <p className="text-muted-foreground text-sm mt-1">"{post.content || post.title}"</p>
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
        <TabsContent value="tickets" className="outline-none space-y-4">
          {loading ? <p className="text-muted-foreground font-bold">Loading...</p> : myEvents.length === 0 ? (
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
                  <Button className="w-full md:w-auto rounded-2xl h-12 px-8 font-bold bg-foreground text-background hover:bg-foreground/90 btn-spring shrink-0">
                    <QrCode className="w-5 h-5 mr-2" /> {e.attendeeStatus === "Waitlisted" ? "View Event" : "View Ticket"}
                  </Button>
                </Link>
              </div>
            ))
          )}
        </TabsContent>

        {/* Tab C: Private Vault */}
        <TabsContent value="vault" className="outline-none space-y-6">
          {reports.length === 0 ? (
            <div className="bg-secondary/50 rounded-3xl p-8 text-center border border-border border-dashed">
               <FileText className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
               <h3 className="font-bold text-xl">Your Private Vault is empty</h3>
               <p className="text-muted-foreground mt-2 max-w-md mx-auto">Saved MindSpark AI Reports and bookmarked Collabs will appear here.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {reports.map(r => (
                <div key={r.id} className="bg-white p-6 rounded-3xl border border-border space-y-3 shadow-sm hover:border-primary transition-colors cursor-pointer btn-spring">
                  <div className="flex justify-between items-start">
                    <h4 className="font-black text-lg leading-tight pr-4">{r.generatedTitle || "MindSpark Report"}</h4>
                    <span className="text-xs font-bold text-primary bg-primary/10 px-2 py-1 rounded-md capitalize shrink-0">{r.aiPersona}Spark</span>
                  </div>
                  <p className="text-sm font-medium text-muted-foreground line-clamp-3">{r.theVerdict}</p>
                  <p className="text-xs font-bold text-muted-foreground mt-2">
                    {r.createdAt?.toDate ? r.createdAt.toDate().toLocaleDateString() : "Just now"}
                  </p>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Tab D: Settings */}
        <TabsContent value="settings" className="outline-none bg-white p-8 rounded-[32px] border border-border space-y-8">
          
          <section className="space-y-4">
            <h3 className="font-bold text-xl border-b border-border pb-4">Account & Security</h3>
            
            <div className="flex flex-col md:flex-row gap-8 items-start">
              <div className="space-y-2">
                <label className="text-sm font-bold">Profile Picture</label>
                <ImageUpload value={avatarUrl} onChange={setAvatarUrl} aspectRatio="1:1" />
              </div>
              
              <div className="flex-1 space-y-6 w-full">
                <div className="space-y-2">
                  <label className="text-sm font-bold">Change Password</label>
                  <Input 
                    type="password" 
                    value={newPassword} 
                    onChange={e=>setNewPassword(e.target.value)} 
                    placeholder="Enter new password to change..." 
                    className="rounded-full h-12 px-6" 
                  />
                  <p className="text-xs text-muted-foreground font-medium pl-2">Leave blank if you don't want to change your password. Note: Only applies to email/password logins.</p>
                </div>
                
                <div className="bg-secondary/30 p-4 rounded-2xl border border-border space-y-3">
                  <h4 className="font-bold text-sm">Notifications</h4>
                  {([
                    ["eventReminders", "Event reminders", "24 hours and 1 hour before events you registered for."],
                    ["applicationUpdates", "Application updates", "When a project accepts or declines your role application."],
                    ["collabRequests", "Collab requests", "When someone applies to one of your Collabs."],
                    ["mentions", "Mentions", "When someone @mentions you in a post or comment."],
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
            <h3 className="font-bold text-xl border-b border-border pb-4">Personal Details</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-sm font-bold">Display Name</label>
                <Input value={displayName} onChange={e=>setDisplayName(e.target.value)} className="rounded-2xl h-12 px-6" />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold">Username</label>
                <Input value={user.username || ""} disabled className="rounded-2xl h-12 px-6 opacity-50 cursor-not-allowed" />
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-bold">Bio</label>
              <Textarea value={bio} onChange={e=>setBio(e.target.value)} placeholder="Aspiring software engineer..." className="rounded-2xl p-4 min-h-[100px] resize-none" />
            </div>
          </section>

          <section className="space-y-4">
            <h3 className="font-bold text-xl border-b border-border pb-4">Academics & Skills</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-sm font-bold">Intended Major</label>
                <Select value={intendedMajor} onValueChange={val => setIntendedMajor(val ?? "")}>
                  <SelectTrigger className="rounded-2xl h-12 px-6">
                    <SelectValue placeholder="Select Major" />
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
                <label className="text-sm font-bold">Dream University</label>
                <Select value={dreamUni} onValueChange={val => setDreamUni(val ?? "")}>
                  <SelectTrigger className="rounded-2xl h-12 px-6">
                    <SelectValue placeholder="Select University" />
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
                <Input value={skillsStr} onChange={e=>setSkillsStr(e.target.value)} placeholder="Python, React, UI Design" className="rounded-2xl h-12 px-6" />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold">Languages (comma separated)</label>
                <Input value={languagesStr} onChange={e=>setLanguagesStr(e.target.value)} placeholder="English, Spanish" className="rounded-2xl h-12 px-6" />
              </div>
            </div>
          </section>
          
          <section className="space-y-4">
            <h3 className="font-bold text-xl border-b border-border pb-4">Links</h3>
            <p className="text-sm text-muted-foreground">How students reach you after a Collab is accepted. A full link or just your handle.</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {([
                ["telegram", "Telegram", "@username"],
                ["instagram", "Instagram", "@username"],
                ["linkedin", "LinkedIn", "https://linkedin.com/in/..."],
                ["github", "GitHub", "username"],
              ] as const).map(([key, label, placeholder]) => (
                <div key={key} className="space-y-2">
                  <label className="text-sm font-bold">{label}</label>
                  <Input value={links[key]} onChange={e => setLinks(l => ({ ...l, [key]: e.target.value }))} placeholder={placeholder} className="rounded-2xl h-12 px-6" />
                </div>
              ))}
            </div>
          </section>

          <div className="flex justify-end pt-4">
            <Button onClick={handleSave} disabled={saving} className="rounded-2xl h-14 px-10 text-lg font-bold bg-primary text-primary-foreground hover:bg-primary/90 btn-spring">
              {saving ? "Saving..." : "Save Settings"}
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
                {userData.termsAcceptedAt?.toDate ? ` on ${userData.termsAcceptedAt.toDate().toLocaleDateString()}` : ""}.
              </p>
            )}
          </section>

          <section className="space-y-4 border border-destructive/30 rounded-3xl p-6">
            <h3 className="font-bold text-xl text-destructive">Danger Zone</h3>
            <p className="text-sm text-muted-foreground">
              Deleting your account hides your profile right away and removes your data after 14 days.
              You can change your mind by signing in during that time.
            </p>
            <Button onClick={() => setDeleteOpen(true)} variant="outline" className="rounded-2xl font-bold border-destructive text-destructive hover:bg-destructive hover:text-white">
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
                  <Input value={deleteConfirm} onChange={e => setDeleteConfirm(e.target.value)} autoComplete="off" className="rounded-2xl h-12 px-4" />
                </div>
                {usesPassword && (
                  <div className="space-y-2">
                    <label className="text-sm font-bold">Your password</label>
                    <Input type="password" value={deletePassword} onChange={e => setDeletePassword(e.target.value)} autoComplete="current-password" className="rounded-2xl h-12 px-4" />
                  </div>
                )}
                <label className="flex items-center gap-3 text-sm font-medium cursor-pointer">
                  <input type="checkbox" checked={deletePosts} onChange={e => setDeletePosts(e.target.checked)} className="h-4 w-4 accent-[#8A0029]" />
                  Also delete my posts and comments
                </label>
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setDeleteOpen(false)} className="rounded-2xl">Cancel</Button>
                <Button
                  onClick={handleRequestDeletion}
                  disabled={deleting || deleteConfirm.trim().toLowerCase() !== (user?.username || "") || (usesPassword && !deletePassword)}
                  className="rounded-2xl font-bold bg-destructive text-white hover:bg-destructive/90"
                >
                  {deleting ? "Deleting..." : usesPassword ? "Delete my account" : "Confirm with Google & delete"}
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
  return (
    <Link href={`/projects/${p.id}`}>
      <div className="bg-white p-6 rounded-3xl border border-border hover:border-primary transition-colors btn-spring h-full flex items-center gap-4 cursor-pointer">
        <div className="w-12 h-12 rounded-2xl bg-secondary shrink-0 overflow-hidden">
          {p.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.logoUrl} alt={p.name} className="w-full h-full object-cover" />
          )}
        </div>
        <div>
          <h3 className="font-bold">{p.name}</h3>
          <p className="text-xs font-bold text-muted-foreground uppercase">{p.category}</p>
        </div>
      </div>
    </Link>
  );
}
