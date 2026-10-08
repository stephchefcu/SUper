"use client";

import { Button, buttonVariants } from "@/components/ui/button";
import { BackLink, PageMessage } from "@/components/page-header";
import { ReviewStatus } from "@/components/review-status";
import { EventCard } from "@/components/event-card";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { BarChart3, Globe, Users } from "lucide-react";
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
import { StorageImage } from "@/components/storage-image";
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
        console.error(err);
        setLoading(false);
      }
    }
    fetchProject();

    // Fetch Events
    const eventsQuery = query(
      collection(db, "events"),
      where("projectId", "==", params.id),
      orderBy("startDateTime", "asc"),
      limit(5)
    );
    const unsubEvents = onSnapshot(eventsQuery, snap => {
      setEvents(snap.docs.map(d => ({id: d.id, ...d.data()})));
    });

    return () => unsubEvents();
  }, [params.id, user]);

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

  if (loading) return <PageMessage>Loading project…</PageMessage>;
  if (!project) return <PageMessage>This project doesn&apos;t exist or was removed.</PageMessage>;
  const visibleEvents = events.filter(ev => ev.status !== "Cancelled" && (ev.approvalStatus === "Approved" || userRole === "Leader"));

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-16 *:max-w-4xl">
      <BackLink href="/projects" label="Projects" />

      {userRole === "Leader" && (
        <ReviewStatus status={project.approvalStatus} rejectionReason={project.rejectionReason}
          changesNote={project.changesRequested?.note} editHref={`/projects/${params.id}/manage`} />
      )}

      {/* 1. Hero */}
      <div className="flex flex-col items-center gap-6 rounded-3xl border border-border bg-card p-6 text-center md:flex-row md:items-start md:p-8 md:text-left">
        <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-primary/10 text-4xl font-bold text-primary md:size-28">
          {project.logoUrl ? (
            <StorageImage src={project.logoUrl} alt={project.name} size={112} priority />
          ) : (
            project.name?.charAt(0).toUpperCase()
          )}
        </div>

        <div className="w-full min-w-0 flex-1 space-y-4">
          <div>
            <Badge variant="secondary" className="mb-2">{project.category}</Badge>
            <h1 className="text-3xl font-bold tracking-tight md:text-4xl">{project.name}</h1>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-muted-foreground md:justify-start">
            <Users className="size-4" />
            <span>{project.memberCount || 1} {(project.memberCount || 1) === 1 ? "member" : "members"}</span>
            <span aria-hidden>·</span>
            <span>{project.followerCount || 0} {(project.followerCount || 0) === 1 ? "follower" : "followers"}</span>
            {project.approvalStatus === "Approved" && (
              <Button onClick={handleFollow} size="sm" variant={following ? "secondary" : "outline"} className="ml-2">
                {following ? "Following" : "Follow"}
              </Button>
            )}
          </div>

          {/* 2. Smart Action Bar */}
          <div className="flex flex-wrap items-center justify-center gap-2 border-t border-border pt-4 md:justify-start">
            {myRequest && userRole !== "Leader" && (
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="h-9 px-3 text-sm">
                  {myRequest.targetRole ? `Applied as ${myRequest.targetRole}` : "Request sent"} · waiting for a Leader
                </Badge>
                <Button variant="ghost" size="sm" onClick={withdrawRequest}>Withdraw</Button>
              </div>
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

            {/* A titled role (roleTitle) is what distinguishes applying from a plain Join */}
            {userRole !== "Leader" && !myRoleTitle && !myRequest && project.approvalStatus === "Approved" && (
              <>
                {project.isRecruiting && (project.openRoles || []).length > 0 && (
                  <Dialog open={modalOpen} onOpenChange={setModalOpen}>
                    <DialogTrigger render={<Button variant="outline">Apply for a role</Button>} />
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
                              {(project.openRoles || []).map((role: string) => (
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
                )}
              </>
            )}

            {userRole === "Member" && (
              <Button onClick={handleLeave} variant="destructive">Leave project</Button>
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
                  <Button onClick={handleLeave} variant="destructive">Leave project</Button>
                ) : (
                  // The only Leader can't leave: hand over or archive instead.
                  <>
                    <Link href={`/projects/${params.id}/manage#roster`} className={buttonVariants({ variant: "outline" })}>Transfer leadership</Link>
                    <Link href={`/projects/${params.id}/manage#danger`} className={buttonVariants({ variant: "destructive" })}>Archive project</Link>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* 3. Recruiting */}
      {project.isRecruiting && project.openRoles && project.openRoles.length > 0 && (
        <div className="flex flex-col gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-5 sm:flex-row sm:items-center">
          <p className="font-semibold text-primary">Looking for</p>
          <div className="flex flex-wrap gap-2">
            {project.openRoles.map((role: string) => (
              <Badge key={role} variant="outline" className="border-primary/30 bg-background">{role}</Badge>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-10 rounded-3xl border border-border bg-card p-6 md:p-8">
        <section>
          <h2 className="mb-3 text-xl font-bold tracking-tight">About</h2>
          <RichText html={project.description} className="max-w-3xl text-foreground/80" />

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

        {visibleEvents.length > 0 && (
          <section>
            <h2 className="mb-4 text-xl font-bold tracking-tight">Events</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {visibleEvents.map(ev => (
                <div key={ev.id} className="relative">
                  <EventCard event={ev} />
                  {ev.approvalStatus !== "Approved" && <Badge variant="secondary" className="absolute top-5 right-5">{ev.approvalStatus}</Badge>}
                </div>
              ))}
            </div>
          </section>
        )}

        <section>
          <h2 className="mb-4 text-xl font-bold tracking-tight">Team</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {leaders.length === 0 ? (
              <p className="text-muted-foreground">No members yet.</p>
            ) : leaders.map((m) => (
              <Link key={m.id} href={`/profile/${m.id}`} className="flex items-center gap-3 rounded-2xl border border-border p-3 transition-colors hover:border-foreground/20 hover:bg-muted/40">
                <div className="size-11 shrink-0 overflow-hidden rounded-full bg-secondary">
                  {m.avatarUrl ? (
                    <StorageImage src={m.avatarUrl} alt="" size={44} />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-primary/10 text-primary font-bold">
                      {(m.fullName || m.username || "?").charAt(0)}
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate font-semibold">{m.fullName || m.username || "Student"}</p>
                  <p className="truncate text-sm text-muted-foreground">{m.role === "Leader" ? "Leader" : m.roleTitle || "Member"}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
