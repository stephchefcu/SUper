"use client";

import { Button, buttonVariants } from "@/components/ui/button";
import { BackLink, MissingPage, TITLE_CLASS } from "@/components/page-header";
import { DetailSkeleton } from "@/components/skeletons";
import { ReviewStatus } from "@/components/review-status";
import { CategoryTag, DateBlock, eventPlace, eventStart, formatTime } from "@/components/event-card";
import { ClubCover, ProjectLogo } from "@/components/project-tile";
import { PersonAvatar } from "@/components/person-avatar";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { BarChart3, ChevronRight, Globe } from "lucide-react";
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
  return host || t("project.website");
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
import type { AnyDoc } from "@/lib/types";
import { errorText } from "@/lib/errors";
import { confirmAction } from "@/components/app-dialogs";
import { t } from "@/i18n/translate";
import { ClubBadge } from "@/components/club-settings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { officerTitleKey, officerTitleOf, presidentIdOf } from "@/lib/projects";
import { ClubLookingFor, ClubPostsList, hasOpenRoles, useClubPosts } from "@/components/club-posts";
import { useNow } from "@/lib/use-now";
import { ShareMenu } from "@/components/share-menu";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface GenericDoc { id: string; [key: string]: any }

export default function ProjectDetailsPage(props: { params: Promise<{ id: string }> }) {
  const now = useNow();
  const params = use(props.params);
  const { user } = useAuth();

  const [project, setProject] = useState<GenericDoc | null>(null);
  const [userRole, setUserRole] = useState<"none" | "Member" | "Leader">("none");
  const [leaders, setLeaders] = useState<GenericDoc[]>([]);
  const [following, setFollowing] = useState(false);
  const [loading, setLoading] = useState(true);

  // Application state
  const [events, setEvents] = useState<AnyDoc[]>([]);
  const clubPosts = useClubPosts(params.id);
  // My open join request or role application (applicants/{uid}), decided by a Leader
  const [myRequest, setMyRequest] = useState<GenericDoc | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinNote, setJoinNote] = useState("");
  const [joinAnswers, setJoinAnswers] = useState<string[]>([]);
  const [officialOpen, setOfficialOpen] = useState(false);
  const [clubTab, setClubTab] = useState("overview");
  const [officialPitch, setOfficialPitch] = useState("");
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
      toast.error(errorText(e, t("project.followFailed")));
    }
  };

  // Joining follows the club's setting: open clubs take you at once; otherwise it's a request the
  // officers accept or decline (with the club's questions), and the student is notified.
  const handleJoin = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!user) return toast.error(t("eventForm.signIn"));
    setJoining(true);
    try {
      const res = await httpsCallable<object, { status: string }>(functions, "joinProject")({
        projectId: params.id, message: joinNote.trim(), answers: joinAnswers.map((a) => a.trim()),
      });
      if (res.data.status === "Joined") {
        setUserRole("Member");
        toast.success(t("clubs.joined", { name: project?.name || "" }));
        return;
      }
      setMyRequest({ id: user.uid, type: "Join", status: "Pending" });
      setJoinOpen(false);
      setJoinNote("");
      setJoinAnswers([]);
      toast.success(t("project.requestSent"));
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
      toast.success(t("project.withdrawn"));
    } catch (err) {
      toast.error(errorText(err, t("project.withdrawFailed")));
    }
  };

  const handleLeave = async () => {
    if (!user) return;
    if (!await confirmAction({ title: t("project.leaveTitle", { name: project?.name || "" }), description: t("project.leaveBody"),
      confirmLabel: t("project.leave"), destructive: true })) return;
    try {
      await httpsCallable(functions, "leaveProject")({ projectId: params.id });

      setUserRole("none");
      toast.success(t("project.left"));
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  if (loading) return <DetailSkeleton withLogo />;
  if (!project) return <MissingPage title={t("project.missing")} href="/clubs" label={t("project.seeAllClubs")} />;
  const shownEvents = events.filter(ev => ev.status !== "Cancelled" && (ev.approvalStatus === "Approved" || isLeader));
  const endMs = (ev: AnyDoc) => ev.endDateTime?.toMillis?.() ?? eventStart(ev)?.getTime() ?? 0;
  const upcomingEvents = shownEvents.filter(ev => endMs(ev) >= now).reverse(); // soonest first
  // What the club is looking for: its open "Looking for" posts (apply there).
  const recruiting = hasOpenRoles(clubPosts);
  const lookingFor = <ClubLookingFor posts={clubPosts} canPost={isLeader && project?.approvalStatus === "Approved"} projectId={params.id} />;
  const pastEvents = shownEvents.filter(ev => endMs(ev) < now).slice(0, 3);   // most recent first
  const memberCount: number = project.memberCount || 1;
  const followerCount: number = project.followerCount || 0;
  // A titled role (roleTitle) is what distinguishes applying from a plain Join
  // Officers first, then members with a role title, then everyone else.
  const teamList = (
    <>
      {leaders.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("project.noMembers")}</p>
          ) : (
            <div className="space-y-1">
              {leaders.map((m) => (
                <Link key={m.id} href={`/profile/${m.id}`} className="group -mx-2 flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-muted">
                  <PersonAvatar name={m.fullName || m.username} src={m.avatarUrl} size={40} />
                  <span className="min-w-0 leading-tight">
                    <span className="block truncate font-semibold">{m.fullName || m.username || t("project.student")}</span>
                    <span className="block truncate text-sm text-muted-foreground">{m.role === "Leader" ? t(`clubs.titles.${officerTitleKey(officerTitleOf(m, leaders))}`) : m.roleTitle || t("projects.member")}</span>
                  </span>
                </Link>
              ))}
            </div>
          )}
    </>
  );

  // About: in Overview on phones, at the top of the right column on laptops (as in the design)
  const aboutSection = (
    <section>
      <h2 className="mb-3 text-lg font-bold tracking-tight">{t("project.about")}</h2>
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
  );

  return (
    <div className="space-y-8 pb-16">
      <BackLink href="/clubs" label={t("nav.projects")} />

      {userRole === "Leader" && (
        <ReviewStatus status={project.approvalStatus} rejectionReason={project.rejectionReason}
          changesNote={project.changesRequested?.note} editHref={`/clubs/${params.id}/manage`} />
      )}

      {/* 1. Banner, logo and name */}
      <div>
        <div className="relative h-32 overflow-hidden rounded-3xl bg-secondary sm:h-44">
          <ClubCover project={project} sizes="(max-width: 1280px) 100vw, 1100px" />
        </div>
        <div className="flex flex-col gap-4 px-1 sm:flex-row sm:items-end sm:px-6">
          <ProjectLogo project={project} size={104} className="relative -mt-12 border-4 border-background sm:-mt-14" />
          <div className="min-w-0 flex-1 space-y-2 sm:pb-1">
            <h1 className={`text-3xl leading-tight md:text-4xl ${TITLE_CLASS}`}>{project.name}</h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
              <ClubBadge clubType={project.clubType} />
              {project.category && <CategoryTag category={project.category} />}
              {project.branch && <span>{t("eventPage.branchName", { branch: project.branch })}</span>}
              <span>{t("projects.members", { count: memberCount })}</span>
              {followerCount > 0 && <span>{t("projectInsights.followers", { count: followerCount })}</span>}
            </div>
          </div>
        </div>

        {/* 2. Actions */}
        <div className="mt-5 flex flex-wrap items-center gap-2 px-1 sm:px-6">
          {myRequest && userRole !== "Leader" && (
            <>
              <Badge variant="secondary" className="h-9 px-3 text-sm">
                {myRequest.targetRole ? t("project.appliedAs", { role: myRequest.targetRole }) : t("project.requestSentShort")} · {t("project.waitingLeader")}
              </Badge>
              <Button variant="ghost" size="sm" onClick={withdrawRequest}>{t("project.withdraw")}</Button>
            </>
          )}
          {userRole === "none" && !myRequest && project.approvalStatus === "Approved" && project.joinPolicy === "invite" && (
            <Badge variant="secondary" className="h-9 px-3 text-sm">{t("clubs.inviteOnly")}</Badge>
          )}
          {userRole === "none" && !myRequest && project.approvalStatus === "Approved" && project.joinPolicy === "open" && (
            <Button onClick={() => handleJoin()} loading={joining}>{t("clubs.join")}</Button>
          )}
          {userRole === "none" && !myRequest && project.approvalStatus === "Approved" && (project.joinPolicy || "approve") === "approve" && (
            <Dialog open={joinOpen} onOpenChange={setJoinOpen}>
              <DialogTrigger render={<Button>{t("project.askToJoin")}</Button>} />
              <DialogContent className="gap-0 p-6 sm:max-w-md">
                <DialogHeader>
                  <DialogTitle className="text-lg font-bold">{t("project.askToJoinName", { name: project.name })}</DialogTitle>
                </DialogHeader>
                <form onSubmit={handleJoin} className="grid gap-4 py-4">
                  <p className="text-sm text-muted-foreground">{t("project.joinHint")}</p>
                  {(project.joinQuestions || []).map((q: string, i: number) => (
                    <div key={i} className="space-y-2">
                      <label htmlFor={`join-q${i}`} className="text-sm font-semibold">{q}</label>
                      <Textarea id={`join-q${i}`} value={joinAnswers[i] || ""} maxLength={300} className="min-h-16 resize-none"
                        onChange={e => setJoinAnswers((list) => { const next = [...list]; next[i] = e.target.value; return next; })} />
                    </div>
                  ))}
                  <div className="space-y-2">
                    <label htmlFor="join-note" className="text-sm font-semibold">{t("project.joinMessage")}</label>
                    <Textarea id="join-note" value={joinNote} onChange={e => setJoinNote(e.target.value)} maxLength={300}
                      placeholder={t("project.joinPlaceholder")} className="min-h-24 resize-none" />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" onClick={() => setJoinOpen(false)}>{t("common.cancel")}</Button>
                    <Button type="submit" disabled={joining} loading={joining}>{joining ? t("project.sending") : t("project.sendRequest")}</Button>
                  </div>
                </form>
              </DialogContent>
            </Dialog>
          )}
          {/* Members (officers included) already get the club's posts and events: no Follow for them */}
          {project.approvalStatus === "Approved" && userRole === "none" && (
            <Button onClick={handleFollow} variant={following ? "secondary" : "outline"}>
              {following ? t("project.following") : t("project.follow")}
            </Button>
          )}
          {project.approvalStatus === "Approved" && <ShareMenu path={`/clubs/${params.id}`} title={project.name} />}
          {userRole === "Member" && (
            <Button onClick={handleLeave} variant="ghost" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive">{t("project.leave")}</Button>
          )}
          {(userRole === "Leader" || user?.role === "SuperAdmin") && project.approvalStatus === "Approved" && (
            <Link href={`/clubs/${params.id}/insights`} className={buttonVariants({ variant: "outline" })}>
              <BarChart3 data-icon="inline-start" /> {t("eventInsights.title")}
            </Link>
          )}
          {project.clubType === "group" && userRole === "Leader" && presidentIdOf(leaders) === user?.uid && project.approvalStatus === "Approved" && (
            project.officialRequest?.status === "Pending" ? (
              <Badge variant="secondary" className="h-9 px-3 text-sm">{t("clubs.officialPending")}</Badge>
            ) : (
              <Dialog open={officialOpen} onOpenChange={setOfficialOpen}>
                <DialogTrigger render={<Button variant="outline">{t("clubs.goOfficial")}</Button>} />
                <DialogContent className="sm:max-w-md">
                  <DialogHeader><DialogTitle className="text-lg font-bold">{t("clubs.goOfficial")}</DialogTitle></DialogHeader>
                  <p className="text-sm text-muted-foreground">{t("clubs.goOfficialHint")}</p>
                  <Textarea value={officialPitch} onChange={e => setOfficialPitch(e.target.value)} maxLength={5000} className="min-h-32"
                    placeholder={t("projectForm.pitchPlaceholder")} aria-label={t("projectForm.pitch")} />
                  <div className="flex justify-end gap-2">
                    <Button variant="ghost" onClick={() => setOfficialOpen(false)}>{t("common.cancel")}</Button>
                    <Button disabled={!officialPitch.trim()} onClick={async () => {
                      try {
                        await httpsCallable(functions, "requestOfficialClub")({ projectId: params.id, pitch: officialPitch.trim() });
                        setProject((p) => p && { ...p, officialRequest: { status: "Pending" } });
                        setOfficialOpen(false);
                        toast.success(t("clubs.officialSent"));
                      } catch (err) { toast.error(errorText(err)); }
                    }}>{t("clubs.sendToSu")}</Button>
                  </div>
                </DialogContent>
              </Dialog>
            )
          )}
          {userRole === "Leader" && (
            <>
              <Link href={`/clubs/${params.id}/manage`} className={buttonVariants()}>{t("project.manage")}</Link>
              {/* The only Leader can't leave: handing over and archiving live in Manage → Danger zone. */}
              {(project?.leaderCount || 0) > 1 && (
                <Button onClick={handleLeave} variant="ghost" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive">{t("project.leave")}</Button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_280px] lg:gap-12">
        {/* Overview (about, open roles, next event) · Events · Members, like the design's club page */}
        <Tabs value={clubTab} onValueChange={(v) => setClubTab(String(v))} className="min-w-0 gap-6">
          <TabsList>
            <TabsTrigger value="overview">{t("clubs.tabs.overview")}</TabsTrigger>
            <TabsTrigger value="events">{t("clubs.tabs.events")}{upcomingEvents.length ? ` (${upcomingEvents.length})` : ""}</TabsTrigger>
            <TabsTrigger value="posts">{t("clubs.tabs.posts")}</TabsTrigger>
            <TabsTrigger value="members" className="lg:hidden">{t("clubs.tabs.members")}</TabsTrigger>
          </TabsList>
        <TabsContent value="overview" className="min-w-0 space-y-10 outline-hidden">
          {upcomingEvents[0] && (
            <section>
              <h2 className="mb-3 text-lg font-bold tracking-tight">{t("clubs.nextUp")}</h2>
              <ProjectEventRow ev={upcomingEvents[0]} highlight />
            </section>
          )}
          {/* Open roles come before About when there are any, so visitors see the club is recruiting */}
          {recruiting && lookingFor}
          {/* Phones and tablets: About here; laptops have it in the right column */}
          <div className="lg:hidden">{aboutSection}</div>

          {/* Officers with nothing open: the prompt to post a Looking for stays at the end */}
          {!recruiting && lookingFor}

        </TabsContent>
        <TabsContent value="events" className="min-w-0 space-y-10 outline-hidden">
          {upcomingEvents.length === 0 && pastEvents.length === 0 && <p className="text-sm text-muted-foreground">{t("clubs.noEvents")}</p>}
          {upcomingEvents.length > 0 && (
            <section>
              <h2 className="mb-4 text-lg font-bold tracking-tight">{t("projectInsights.comingUp")}</h2>
              <div className="divide-y divide-border">
                {upcomingEvents.map(ev => <ProjectEventRow key={ev.id} ev={ev} highlight={userRole !== "none"} />)}
              </div>
            </section>
          )}

          {pastEvents.length > 0 && (
            <section>
              <h2 className="mb-4 text-lg font-bold tracking-tight">{t("projectInsights.past")}</h2>
              <div className="divide-y divide-border">
                {pastEvents.map(ev => <ProjectEventRow key={ev.id} ev={ev} />)}
              </div>
            </section>
          )}
        </TabsContent>
        <TabsContent value="posts" className="min-w-0 outline-hidden">
          <ClubPostsList posts={clubPosts} canPost={isLeader && project.approvalStatus === "Approved"} projectId={params.id} />
        </TabsContent>
        <TabsContent value="members" className="min-w-0 outline-hidden lg:hidden">{teamList}</TabsContent>
        </Tabs>

        <aside className="hidden min-w-0 space-y-8 lg:block">
          <div className="rounded-2xl border border-border bg-card p-5">{aboutSection}</div>
          <div>
          <h2 className="mb-4 text-lg font-bold tracking-tight">{t("project.team")}</h2>
          {teamList}
          </div>
        </aside>
      </div>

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
      {ev.approvalStatus !== "Approved" && <Badge variant="secondary">{ev.approvalStatus === "Pending" ? t("projects.inReview") : ev.approvalStatus === "Rejected" ? t("projects.rejected") : ev.approvalStatus}</Badge>}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}
