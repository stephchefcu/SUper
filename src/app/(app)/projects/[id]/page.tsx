"use client";

import { Button, buttonVariants } from "@/components/ui/button";
import { BackLink, PageMessage, TITLE_CLASS } from "@/components/page-header";
import { DetailSkeleton } from "@/components/skeletons";
import { ReviewStatus } from "@/components/review-status";
import { CategoryTag, CoverArt, DateBlock, eventPlace, eventStart, formatTime } from "@/components/event-card";
import { ProjectLogo } from "@/components/project-tile";
import { PersonAvatar } from "@/components/person-avatar";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { BarChart3, ChevronRight, Globe, UserPlus } from "lucide-react";
import Link from "next/link";
import { use, useState, useEffect } from "react";
import { db, functions } from "@/lib/firebase";
import { httpsCallable } from "firebase/functions";
import { doc, getDoc, deleteDoc, collection, query, where, getDocs, orderBy, limit, onSnapshot, documentId } from "firebase/firestore";
import { RichText } from "@/components/rich-text";
import { externalHref } from "@/lib/links";

// "Telegram", "Instagram", ... for a social link button
function socialLabel(link: string) {
  let host = "";
  try { host = new URL(link).hostname.replace(/^www\./, ""); } catch { /* not a URL */ }
  if (/(^|\.)t\.me$|telegram/.test(host)) return "Telegram";
  if (/instagram/.test(host)) return "Instagram";
  if (/discord/.test(host)) return "Discord";
  if (/linkedin/.test(host)) return "LinkedIn";
  if (/github/.test(host)) return "GitHub";
  return host || "Website";
}
import { useAuth } from "@/components/auth-provider";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AnyDoc } from "@/lib/types";
import { errorText } from "@/lib/errors";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GenericDoc { id: string; [key: string]: any }

export default function ProjectDetailsPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const { user } = useAuth();

  const [project, setProject] = useState<GenericDoc | null>(null);
  const [userRole, setUserRole] = useState<"none" | "Member" | "Leader">("none");
  const [leaders, setLeaders] = useState<GenericDoc[]>([]);
  const [following, setFollowing] = useState(false);
  const [loading, setLoading] = useState(true);

  // Application state
  const [targetRole, setTargetRole] = useState("");
  const [pitch, setPitch] = useState("");
  const [applying, setApplying] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [events, setEvents] = useState<AnyDoc[]>([]);
  const [myRoleTitle, setMyRoleTitle] = useState("");
  // My open join request or role application (applicants/{uid}), decided by a Leader
  const [myRequest, setMyRequest] = useState<GenericDoc | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinNote, setJoinNote] = useState("");
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    // Everything the page needs to render is read in one parallel round trip; the team roster
    // (members, then their profiles) fills in afterwards without holding the page.
    async function fetchProject() {
      try {
        const [pSnap, memSnap, uMemSnap, followSnap, requestSnap] = await Promise.all([
          getDoc(doc(db, "projects", params.id)),
          getDocs(query(collection(db, `projects/${params.id}/members`), limit(60))),
          user ? getDoc(doc(db, `projects/${params.id}/members`, user.uid)) : Promise.resolve(null),
          user ? getDoc(doc(db, "users", user.uid, "following", `project_${params.id}`)) : Promise.resolve(null),
          user ? getDoc(doc(db, `projects/${params.id}/applicants`, user.uid)).catch(() => null) : Promise.resolve(null),
        ]);
        if (pSnap.exists()) setProject({ id: pSnap.id, ...pSnap.data() });
        setMyRequest(requestSnap?.exists() && requestSnap.data().status === "Pending" ? { id: requestSnap.id, ...requestSnap.data() } : null);
        if (uMemSnap?.exists()) {
          setUserRole(uMemSnap.data().role === "Leader" ? "Leader" : "Member");
          setMyRoleTitle(uMemSnap.data().roleTitle || "");
        }
        setFollowing(!!followSnap?.exists());
        setLoading(false);

        // Team: Leaders first, then members with a role title, then everyone else (roster is public)
        const members = memSnap.docs.map(d => ({ id: d.id, ...d.data() } as GenericDoc));
        const chunks: string[][] = [];
        for (let i = 0; i < members.length; i += 30) chunks.push(members.slice(i, i + 30).map(m => m.id));
        const snaps = await Promise.all(chunks.map(ids => getDocs(query(collection(db, "users"), where(documentId(), "in", ids)))));
        const profiles = new Map<string, GenericDoc>();
        snaps.forEach(snap => snap.docs.forEach(d => profiles.set(d.id, { id: d.id, ...d.data() })));
        const rank = (m: GenericDoc) => (m.role === "Leader" ? 0 : m.roleTitle ? 1 : 2);
        setLeaders(members
          .map(m => ({ ...profiles.get(m.id), ...m }))
          .filter(m => !m.isDeleted && !m.isSuspended)
          .sort((a, b) => rank(a) - rank(b)));
      } catch (err) {
        // permission-denied is expected: a project in review is readable only by its members.
        if ((err as { code?: string }).code !== "permission-denied") console.error(err);
        setLoading(false);
      }
    }
    fetchProject();
  }, [params.id, user]);

  // The project's 20 most recent events (latest start first), split below into what's coming up and
  // what already happened. Leaders also see their events in review or rejected; everyone else can
  // only list approved ones (the rules allow nothing else).
  const isLeader = userRole === "Leader";
  useEffect(() => {
    const eventsQuery = query(
      collection(db, "events"),
      where("projectId", "==", params.id),
      ...(isLeader ? [] : [where("approvalStatus", "==", "Approved")]),
      orderBy("startDateTime", "desc"),
      limit(20)
    );
    return onSnapshot(eventsQuery, snap => {
      setEvents(snap.docs.map(d => ({id: d.id, ...d.data()})));
    }, (err) => { console.error(err); setEvents([]); });
  }, [params.id, isLeader]);

  // Follow Graph: follow a project to see its posts in For You.
  const handleFollow = async () => {
    try {
      const res = await httpsCallable<object, { following: boolean }>(functions, "toggleFollow")({ targetId: params.id, targetType: "project" });
      setFollowing(res.data.following);
      setProject(p => p && { ...p, followerCount: Math.max(0, (p.followerCount || 0) + (res.data.following ? 1 : -1)) });
    } catch (e) {
      toast.error(errorText(e, "Could not update follow."));
    }
  };

  // Joining is a request: the project's Leaders accept or decline it, and the student is notified.
  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return toast.error("Sign in first.");
    setJoining(true);
    try {
      await httpsCallable(functions, "joinProject")({ projectId: params.id, message: joinNote.trim() });
      setMyRequest({ id: user.uid, type: "Join", status: "Pending" });
      setJoinOpen(false);
      setJoinNote("");
      toast.success("Request sent. You'll get a notification when a Leader answers.");
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setJoining(false);
    }
  };

  const withdrawRequest = async () => {
    if (!user) return;
    try {
      await deleteDoc(doc(db, `projects/${params.id}/applicants`, user.uid));
      setMyRequest(null);
      toast.success("Request withdrawn.");
    } catch (err) {
      toast.error(errorText(err, "Could not withdraw the request."));
    }
  };

  const handleLeave = async () => {
    if (!user) return;
    try {
      await httpsCallable(functions, "leaveProject")({ projectId: params.id });

      setUserRole("none");
      toast.success("Left project.");
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  const submitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !targetRole || !pitch) return;
    setApplying(true);
    try {
      await httpsCallable(functions, "applyForRole")({ projectId: params.id, targetRole, pitch });
      setMyRequest({ id: user.uid, type: "Role", targetRole, status: "Pending" });
      toast.success("Application sent. You'll get a notification when a Leader answers.");
      setModalOpen(false);
      setPitch("");
      setTargetRole("");
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setApplying(false);
    }
  };

  if (loading) return <DetailSkeleton withLogo />;
  if (!project) return <PageMessage>This project doesn&apos;t exist or was removed.</PageMessage>;
  const now = Date.now();
  const shownEvents = events.filter(ev => ev.status !== "Cancelled" && (ev.approvalStatus === "Approved" || isLeader));
  const endMs = (ev: AnyDoc) => ev.endDateTime?.toMillis?.() ?? eventStart(ev)?.getTime() ?? 0;
  const upcomingEvents = shownEvents.filter(ev => endMs(ev) >= now).reverse(); // soonest first
  const pastEvents = shownEvents.filter(ev => endMs(ev) < now).slice(0, 3);   // most recent first
  const openRoles: string[] = project.openRoles || [];
  const memberCount: number = project.memberCount || 1;
  const followerCount: number = project.followerCount || 0;
  // A titled role (roleTitle) is what distinguishes applying from a plain Join
  const canApply = userRole !== "Leader" && !myRoleTitle && !myRequest && project.approvalStatus === "Approved";

  return (
    <div className="mx-auto max-w-5xl space-y-8 pb-16">
      <BackLink href="/projects" label="Projects" />

      {userRole === "Leader" && (
        <ReviewStatus status={project.approvalStatus} rejectionReason={project.rejectionReason}
          changesNote={project.changesRequested?.note} editHref={`/projects/${params.id}/manage`} />
      )}

      {/* 1. Banner, logo and name */}
      <div>
        <div className="relative h-32 overflow-hidden rounded-3xl bg-secondary sm:h-44">
          <CoverArt category={project.category} word={String(project.name || "").split(/\s+/)[0]} />
        </div>
        <div className="flex flex-col gap-4 px-1 sm:flex-row sm:items-end sm:px-6">
          <ProjectLogo project={project} size={104} className="relative -mt-12 border-4 border-background sm:-mt-14" />
          <div className="min-w-0 flex-1 space-y-2 sm:pb-1">
            <h1 className={`text-3xl leading-tight md:text-4xl ${TITLE_CLASS}`}>{project.name}</h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
              {project.category && <CategoryTag category={project.category} />}
              <span>{memberCount} {memberCount === 1 ? "member" : "members"}</span>
              {followerCount > 0 && <span>{followerCount} {followerCount === 1 ? "follower" : "followers"}</span>}
            </div>
          </div>
        </div>

        {/* 2. Actions */}
        <div className="mt-5 flex flex-wrap items-center gap-2 px-1 sm:px-6">
          {myRequest && userRole !== "Leader" && (
            <>
              <Badge variant="secondary" className="h-9 px-3 text-sm">
                {myRequest.targetRole ? `Applied as ${myRequest.targetRole}` : "Request sent"} · waiting for a Leader
              </Badge>
              <Button variant="ghost" size="sm" onClick={withdrawRequest}>Withdraw</Button>
            </>
          )}
          {userRole === "none" && !myRequest && project.approvalStatus === "Approved" && (
            <Dialog open={joinOpen} onOpenChange={setJoinOpen}>
              <DialogTrigger render={<Button>Ask to join</Button>} />
              <DialogContent className="gap-0 p-6 sm:max-w-md">
                <DialogHeader>
                  <DialogTitle className="text-lg font-bold">Ask to join {project.name}</DialogTitle>
                </DialogHeader>
                <form onSubmit={handleJoin} className="grid gap-4 py-4">
                  <p className="text-sm text-muted-foreground">The project&apos;s Leaders will accept or decline your request. You&apos;ll get a notification either way.</p>
                  <div className="space-y-2">
                    <label htmlFor="join-note" className="text-sm font-semibold">Message to the Leaders (optional)</label>
                    <Textarea id="join-note" value={joinNote} onChange={e => setJoinNote(e.target.value)} maxLength={300}
                      placeholder="Why do you want to join?" className="min-h-24 resize-none" />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" onClick={() => setJoinOpen(false)}>Cancel</Button>
                    <Button type="submit" disabled={joining} loading={joining}>{joining ? "Sending…" : "Send request"}</Button>
                  </div>
                </form>
              </DialogContent>
            </Dialog>
          )}
          {project.approvalStatus === "Approved" && (
            <Button onClick={handleFollow} variant={following ? "secondary" : "outline"}>
              {following ? "Following" : "Follow"}
            </Button>
          )}
          {userRole === "Member" && (
            <Button onClick={handleLeave} variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive">Leave project</Button>
          )}
          {(userRole === "Leader" || user?.role === "SuperAdmin") && project.approvalStatus === "Approved" && (
            <Link href={`/projects/${params.id}/insights`} className={buttonVariants({ variant: "outline" })}>
              <BarChart3 data-icon="inline-start" /> Insights
            </Link>
          )}
          {userRole === "Leader" && (
            <>
              <Link href={`/projects/${params.id}/manage`} className={buttonVariants()}>Manage project</Link>
              {(project?.leaderCount || 0) > 1 ? (
                <Button onClick={handleLeave} variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive">Leave project</Button>
              ) : (
                // The only Leader can't leave: hand over or archive instead.
                <>
                  <Link href={`/projects/${params.id}/manage#roster`} className={buttonVariants({ variant: "outline" })}>Transfer leadership</Link>
                  <Link href={`/projects/${params.id}/manage#danger`} className={buttonVariants({ variant: "ghost", className: "text-destructive hover:bg-destructive/10 hover:text-destructive" })}>Archive project</Link>
                </>
              )}
            </>
          )}
        </div>
      </div>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_280px] lg:gap-12">
        <div className="min-w-0 space-y-10">
          <section>
            <h2 className="mb-3 text-lg font-bold tracking-tight">About</h2>
            <RichText html={project.description} className="max-w-prose text-foreground/80" />
            {project.socialLinks && project.socialLinks.length > 0 && (
              <div className="mt-5 flex flex-wrap gap-2">
                {project.socialLinks.map((value: string) => externalHref(String(value))).filter((l: string | null): l is string => !!l).map((link: string) => (
                  <a key={link} href={link} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
                    <Globe data-icon="inline-start" />
                    {socialLabel(link)}
                  </a>
                ))}
              </div>
            )}
          </section>

          {/* 3. Open roles: each one can be applied for on its own */}
          {project.isRecruiting && openRoles.length > 0 && (
            <section>
              <h2 className="mb-1 text-lg font-bold tracking-tight">
                Open roles <span className="ml-1 font-medium text-muted-foreground">{openRoles.length}</span>
              </h2>
              <p className="mb-4 text-sm text-muted-foreground">
                {canApply ? "Apply with a short note on why you're a good fit." : userRole === "Leader" ? "Students can apply for these from this page." : "The roles this project is looking for."}
              </p>
              <div className="divide-y divide-border">
                {openRoles.map((role) => (
                  <div key={role} className="flex items-center gap-4 py-3 first:pt-0">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                      <UserPlus className="size-5" />
                    </span>
                    <p className="min-w-0 flex-1 truncate font-semibold">{role}</p>
                    {canApply && (
                      <Button size="sm" variant="outline" onClick={() => { setTargetRole(role); setModalOpen(true); }}>Apply</Button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {upcomingEvents.length > 0 && (
            <section>
              <h2 className="mb-4 text-lg font-bold tracking-tight">Coming up</h2>
              <div className="divide-y divide-border">
                {upcomingEvents.map(ev => <ProjectEventRow key={ev.id} ev={ev} highlight={userRole !== "none"} />)}
              </div>
            </section>
          )}

          {pastEvents.length > 0 && (
            <section>
              <h2 className="mb-4 text-lg font-bold tracking-tight">Past events</h2>
              <div className="divide-y divide-border">
                {pastEvents.map(ev => <ProjectEventRow key={ev.id} ev={ev} />)}
              </div>
            </section>
          )}
        </div>

        <aside className="min-w-0">
          <h2 className="mb-4 text-lg font-bold tracking-tight">Team</h2>
          {leaders.length === 0 ? (
            <p className="text-sm text-muted-foreground">No members yet.</p>
          ) : (
            <div className="space-y-1">
              {leaders.map((m) => (
                <Link key={m.id} href={`/profile/${m.id}`} className="group -mx-2 flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-muted">
                  <PersonAvatar name={m.fullName || m.username} src={m.avatarUrl} size={40} />
                  <span className="min-w-0 leading-tight">
                    <span className="block truncate font-semibold">{m.fullName || m.username || "Student"}</span>
                    <span className="block truncate text-sm text-muted-foreground">{m.role === "Leader" ? "Leader" : m.roleTitle || "Member"}</span>
                  </span>
                </Link>
              ))}
            </div>
          )}
        </aside>
      </div>

      {/* Apply for a role (opened from a role row) */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="gap-0 p-6 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold">Apply to join {project.name}</DialogTitle>
          </DialogHeader>
          <form onSubmit={submitApplication} className="grid gap-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-semibold">Role</label>
              <Select value={targetRole} onValueChange={v => v && setTargetRole(v)} required>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Choose a role" />
                </SelectTrigger>
                <SelectContent>
                  {openRoles.map((role: string) => (
                    <SelectItem key={role} value={role}>{role}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-semibold">Why you?</label>
              <Textarea
                value={pitch}
                onChange={e => setPitch(e.target.value)}
                maxLength={500}
                placeholder="Why are you a good fit for this role?"
                className="min-h-32 resize-none"
                required
              />
            </div>
            <div className="mt-2 flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={applying} loading={applying}>
                {applying ? "Sending…" : "Send application"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// One of the project's events: date, title, time and place; Leaders also see one still in review.
function ProjectEventRow({ ev, highlight = false }: { ev: AnyDoc; highlight?: boolean }) {
  const start = eventStart(ev);
  return (
    <Link href={`/events/${ev.id}`} className="group flex items-center gap-4 py-3.5 first:pt-0">
      <DateBlock date={start} highlight={highlight} />
      <div className="min-w-0 flex-1">
        <h3 className="truncate font-semibold transition-colors group-hover:text-primary">{ev.title}</h3>
        <p className="truncate text-sm text-muted-foreground">{[start ? formatTime(start) : null, eventPlace(ev)].filter(Boolean).join(" · ")}</p>
      </div>
      {ev.approvalStatus !== "Approved" && <Badge variant="secondary">{ev.approvalStatus === "Pending" ? "In review" : ev.approvalStatus}</Badge>}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}
