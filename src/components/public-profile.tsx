"use client";

// View: User Profile (Hybrid), as other students see it. Only the public doc and public
// collections are read: the Overview tab (projects led / joined, recent Moments). Tickets,
// the Private Vault and Settings exist only on the owner's own /profile page.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { collection, collectionGroup, doc, getDoc, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { UserPlus, UserCheck, Contact, Ban, Clock, Check, X } from "lucide-react";
import { toast } from "sonner";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { confirmAction } from "@/components/app-dialogs";
import { peopleApi, type Relationship } from "@/lib/people";
import { TITLE_CLASS } from "@/components/page-header";
import { ProfileSkeleton } from "@/components/skeletons";
import { ProjectRow } from "@/components/project-tile";
import { ProfileHeader, ProfileDetails, HEADER_BUTTON, HEADER_BUTTON_MAIN } from "@/components/profile-header";
import { ShareMenu } from "@/components/share-menu";
import { SectionTitle } from "@/components/section-title";
import { MediaCarousel } from "@/components/media-carousel";
import { errorText } from "@/lib/errors";
import { LINK_LABELS, profileLinkHref } from "@/lib/links";
import { t } from "@/i18n/translate";
import { officerTitleFor } from "@/lib/projects";
import { formatDate } from "@/i18n/dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = { id: string; [key: string]: any };

export function PublicProfile({ uid }: { uid: string }) {
  const { user } = useAuth();
  const router = useRouter();
  const [profile, setProfile] = useState<Doc | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [led, setLed] = useState<Doc[]>([]);
  const [joined, setJoined] = useState<Doc[]>([]);
  const [moments, setMoments] = useState<Doc[]>([]);
  const [following, setFollowing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  // Contacts, requests, blocks and the links this student shares with me (getRelationship).
  const [rel, setRel] = useState<Relationship | null>(null);
  const [relBusy, setRelBusy] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestText, setRequestText] = useState("");

  useEffect(() => {
    if (user && uid === user.uid) router.replace("/profile");
  }, [user, uid, router]);

  useEffect(() => {
    if (!user || uid === user.uid) return;
    let cancelled = false;
    (async () => {
      const [snap, relationship] = await Promise.all([
        getDoc(doc(db, "users", uid)),
        peopleApi.relationship({ uid }).catch(() => null),
      ]);
      const data = snap.data();
      // Suspended, pending-deletion and deleted accounts (and students who blocked me) are not shown.
      if (!data || data.isSuspended || data.isPendingDeletion || data.isDeleted || relationship?.unavailable) {
        if (!cancelled) setStatus("unavailable");
        return;
      }
      if (cancelled) return;
      setProfile({ id: snap.id, ...data });
      setRel(relationship);
      setStatus("ready");
      if (relationship?.blocked) return; // nothing else is loaded for someone I blocked

      const [memberships, posts, followDoc, legacyFollowDoc] = await Promise.all([
        getDocs(query(collectionGroup(db, "members"), where("userId", "==", uid))),
        getDocs(query(collection(db, "posts"), where("authorId", "==", uid), where("isQuarantined", "==", false),
          where("isDeleted", "==", false), where("postType", "==", "Moment"), orderBy("createdAt", "desc"), limit(10))),
        getDoc(doc(db, "users", user.uid, "following", `user_${uid}`)),
        getDoc(doc(db, "users", user.uid, "following", uid)), // follows made before the prefix
      ]);
      const projects = await Promise.all(memberships.docs.map(async (m) => {
        // Projects still in review (or archived) are readable only by their members: skipped here.
        const p = await getDoc(doc(db, "projects", m.data().projectId || m.ref.parent.parent!.id)).catch(() => null);
        const pd = p?.data();
        return p && pd && pd.approvalStatus === "Approved" ? { id: p.id, ...pd, role: m.data().role, roleTitle: m.data().roleTitle, officerTitle: await officerTitleFor(m) } : null;
      }));
      if (cancelled) return;
      const visible = projects.filter(Boolean) as Doc[];
      setLed(visible.filter(p => p.role === "Leader"));
      setJoined(visible.filter(p => p.role !== "Leader"));
      setMoments(posts.docs.map(d => ({ id: d.id, ...d.data() })));
      setFollowing(followDoc.exists() || legacyFollowDoc.exists());
    })().catch((e) => {
      console.error(e);
      if (!cancelled) setStatus("unavailable");
    });
    return () => { cancelled = true; };
  }, [uid, user]);

  const toggleFollow = async () => {
    setFollowBusy(true);
    try {
      const res = await httpsCallable<object, { following: boolean }>(functions, "toggleFollow")({ targetId: uid, targetType: "user" });
      setFollowing(res.data.following);
      setProfile(p => p && { ...p, followersCount: Math.max(0, (p.followersCount || 0) + (res.data.following ? 1 : -1)) });
    } catch (e) {
      toast.error(errorText(e, t("project.followFailed")));
    } finally {
      setFollowBusy(false);
    }
  };

  // Runs a contact or block action, then reloads the relationship (links may now be visible).
  const relAction = async (action: () => Promise<unknown>, done: string) => {
    setRelBusy(true);
    try {
      await action();
      toast.success(done);
      setRel(await peopleApi.relationship({ uid }));
      return true;
    } catch (e) {
      toast.error(errorText(e));
      return false;
    } finally {
      setRelBusy(false);
    }
  };
  const name = String(profile?.fullName || profile?.username || "");
  const sendRequest = async () => {
    if (await relAction(() => peopleApi.request({ to: uid, message: requestText.trim() }), t("people.requestSent"))) {
      setRequestOpen(false);
      setRequestText("");
    }
  };
  const removeContact = async () => {
    if (!await confirmAction({ title: t("people.removeTitle", { name }), description: t("people.removeBody"), confirmLabel: t("people.remove"), destructive: true })) return;
    await relAction(() => peopleApi.remove({ uid }), t("people.removed"));
  };
  const withdraw = async () => {
    if (!await confirmAction({ title: t("people.withdrawTitle"), description: t("people.withdrawBody", { name }), confirmLabel: t("people.withdraw") })) return;
    await relAction(() => peopleApi.withdraw({ to: uid }), t("people.withdrawn"));
  };
  const block = async () => {
    if (!await confirmAction({ title: t("people.blockTitle", { name }), description: t("people.blockBody"), confirmLabel: t("people.block"), destructive: true })) return;
    if (await relAction(() => peopleApi.block({ uid }), t("people.blocked", { name }))) {
      setFollowing(false);
      setLed([]); setJoined([]); setMoments([]);
    }
  };

  if (status === "loading") return <ProfileSkeleton />;
  if (status === "unavailable" || !profile) {
    return (
      <div className="mx-auto max-w-md space-y-4 py-24 text-center">
        <h1 className={`text-2xl ${TITLE_CLASS}`}>{t("profile.unavailable")}</h1>
        <Link href="/dashboard" className={buttonVariants({ variant: "outline" })}>{t("profile.backToCommunity")}</Link>
      </div>
    );
  }

  if (rel?.blocked) {
    return (
      <div className="mx-auto max-w-md space-y-4 py-24 text-center">
        <h1 className={`text-2xl ${TITLE_CLASS}`}>{t("people.youBlocked", { name })}</h1>
        <p className="text-sm text-muted-foreground">{t("people.youBlockedHint")}</p>
        <Button variant="outline" disabled={relBusy} onClick={() => relAction(() => peopleApi.unblock({ uid }), t("people.unblocked", { name })).then((ok) => ok && window.location.reload())}>
          {t("people.unblock")}
        </Button>
      </div>
    );
  }

  // Links come from getRelationship: shown only when this student shares them with me.
  const links = Object.entries((rel?.links || {}) as Record<string, string>)
    .map(([kind, value]) => [kind, typeof value === "string" ? profileLinkHref(kind, value) : null] as const)
    .filter((l): l is readonly [string, string] => !!l[1]);

  const projects = [...led, ...joined];

  return (
    // Laptops: the profile in the main column and their clubs on the right (as in the design)
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-10 lg:col-start-1 lg:row-start-1">
      <ProfileHeader
        name={profile.fullName || profile.username}
        username={profile.username}
        avatarUrl={profile.avatarUrl}
        bio={profile.bio}
        available={profile.isAvailableForProjects !== false}
        stats={[
          { key: "projects", value: projects.length },
          { key: "followers", value: profile.followersCount || 0 },
        ]}
        actions={<>
          <Button onClick={toggleFollow} disabled={followBusy} className={following ? HEADER_BUTTON : HEADER_BUTTON_MAIN} title={t("people.followMeans")}>
            {following ? <><UserCheck data-icon="inline-start" /> {t("project.following")}</> : <><UserPlus data-icon="inline-start" /> {t("project.follow")}</>}
          </Button>
          {rel?.contact ? (
            <Button onClick={removeContact} disabled={relBusy} className={HEADER_BUTTON}><Check data-icon="inline-start" /> {t("people.isContact")}</Button>
          ) : rel?.request === "sent" ? (
            <Button onClick={withdraw} disabled={relBusy} className={HEADER_BUTTON}><Clock data-icon="inline-start" /> {t("people.requested")}</Button>
          ) : rel?.request === "received" ? null : rel?.canRequest ? (
            <Button onClick={() => setRequestOpen(true)} disabled={relBusy} className={HEADER_BUTTON} title={t("people.contactMeans")}><Contact data-icon="inline-start" /> {t("people.addContact")}</Button>
          ) : null}
          {profile.username && <ShareMenu path={`/@${profile.username}`} title={name} className={`${HEADER_BUTTON} border-transparent`} />}
          <Button onClick={block} disabled={relBusy} className={HEADER_BUTTON} aria-label={t("people.blockTitle", { name })}>
            <Ban data-icon="inline-start" /> {t("people.block")}
          </Button>
        </>}
        links={links.map(([kind, href]) => ({ label: LINK_LABELS[kind] || kind, href }))}
      />

      {/* Two different things: following (their posts in your feed) and contacts (each other's links) */}
      {!rel?.contact && rel?.request !== "received" && (
        <p className="text-sm text-muted-foreground">{t("people.followVsContact")}</p>
      )}

      {rel?.request === "received" && (
        <section className="flex flex-col gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{t("people.wantsToConnect", { name })}</p>
            {rel.receivedMessage && <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">“{rel.receivedMessage}”</p>}
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" disabled={relBusy} onClick={() => relAction(() => peopleApi.respond({ from: uid, accept: true }), t("people.accepted", { name }))}>
              <Check data-icon="inline-start" /> {t("people.accept")}
            </Button>
            <Button size="sm" variant="outline" disabled={relBusy} onClick={() => relAction(() => peopleApi.respond({ from: uid, accept: false }), t("people.declined"))}>
              <X data-icon="inline-start" /> {t("people.decline")}
            </Button>
          </div>
        </section>
      )}

      {links.length === 0 && profile.hasLinks && rel?.linksVisibility === "connections" && !rel.contact && (
        <p className="text-sm text-muted-foreground">{t("people.linksForContacts", { name })}</p>
      )}

      <ProfileDetails profile={profile} />
      </div>

      <section className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <SectionTitle title={t("nav.projects")} />
        {projects.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("profile.noProjectsOther")}</p>
        ) : (
          <div className="divide-y divide-border">
            {projects.map(p => <ProjectRow key={p.id} project={p} role={p.role} roleTitle={p.roleTitle} officerTitle={p.officerTitle} />)}
          </div>
        )}
      </section>

      <section className="min-w-0 lg:col-start-1 lg:row-start-2">
        <SectionTitle title={t("profile.posts")} />
        {moments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("community.empty")}.</p>
        ) : (
          <div className="space-y-6">
            {moments.map(m => (
              <article key={m.id} className="border-l-[3px] border-primary pl-4">
                <p className="whitespace-pre-line">{m.content}</p>
                {m.media?.length > 0 && (
                  <div className="mt-3 overflow-hidden rounded-2xl">
                    <MediaCarousel media={m.media} sizes="(max-width: 768px) 100vw, 720px" shape="square" />
                  </div>
                )}
                {m.createdAt?.toDate && (
                  <p className="mt-1.5 text-xs text-muted-foreground">{formatDate(m.createdAt.toDate(), { day: "numeric", month: "short", year: "numeric" })}</p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <Dialog open={requestOpen} onOpenChange={setRequestOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("people.requestTitle", { name })}</DialogTitle>
            <DialogDescription>{t("people.requestIntro")}</DialogDescription>
          </DialogHeader>
          <Textarea value={requestText} onChange={(e) => setRequestText(e.target.value.slice(0, 300))} placeholder={t("people.requestPlaceholder")}
            aria-label={t("people.requestLabel")} className="min-h-24 resize-none" />
          <p className="text-right text-xs text-muted-foreground">{requestText.length}/300</p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRequestOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={sendRequest} disabled={relBusy}>{t("people.sendRequest")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
