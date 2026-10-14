"use client";

// View: User Profile (Hybrid), as other students see it. Only the public doc and public
// collections are read: the Overview tab (projects led / joined, recent Moments). Tickets,
// the Private Vault and Settings exist only on the owner's own /profile page.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { collection, collectionGroup, doc, getDoc, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { ExternalLink, UserPlus, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { TITLE_CLASS } from "@/components/page-header";
import { ProfileSkeleton } from "@/components/skeletons";
import { ProjectRow } from "@/components/project-tile";
import { ProfileHeader, ProfileDetails, HEADER_BUTTON, HEADER_BUTTON_MAIN } from "@/components/profile-header";
import { SectionTitle } from "@/components/section-title";
import { MediaCarousel } from "@/components/media-carousel";
import { errorText } from "@/lib/errors";
import { profileLinkHref } from "@/lib/links";
import { intlLocale, t } from "@/i18n/translate";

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

  useEffect(() => {
    if (user && uid === user.uid) router.replace("/profile");
  }, [user, uid, router]);

  useEffect(() => {
    if (!user || uid === user.uid) return;
    let cancelled = false;
    (async () => {
      const snap = await getDoc(doc(db, "users", uid));
      const data = snap.data();
      // Suspended, pending-deletion and deleted accounts are not shown to others.
      if (!data || data.isSuspended || data.isPendingDeletion || data.isDeleted) {
        if (!cancelled) setStatus("unavailable");
        return;
      }
      if (cancelled) return;
      setProfile({ id: snap.id, ...data });
      setStatus("ready");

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
        return p && pd && pd.approvalStatus === "Approved" ? { id: p.id, ...pd, role: m.data().role, roleTitle: m.data().roleTitle } : null;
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

  if (status === "loading") return <ProfileSkeleton />;
  if (status === "unavailable" || !profile) {
    return (
      <div className="mx-auto max-w-md space-y-4 py-24 text-center">
        <h1 className={`text-2xl ${TITLE_CLASS}`}>{t("profile.unavailable")}</h1>
        <Link href="/community" className={buttonVariants({ variant: "outline" })}>{t("profile.backToCommunity")}</Link>
      </div>
    );
  }

  const links = Object.entries((profile.externalLinks || {}) as Record<string, string>)
    .map(([kind, value]) => [kind, typeof value === "string" ? profileLinkHref(kind, value) : null] as const)
    .filter((l): l is readonly [string, string] => !!l[1]);

  const projects = [...led, ...joined];

  return (
    <div className="mx-auto max-w-4xl space-y-10">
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
          <Button onClick={toggleFollow} disabled={followBusy} className={following ? HEADER_BUTTON : HEADER_BUTTON_MAIN}>
            {following ? <><UserCheck data-icon="inline-start" /> {t("project.following")}</> : <><UserPlus data-icon="inline-start" /> {t("project.follow")}</>}
          </Button>
          {links.map(([kind, href]) => (
            <a key={kind} href={href} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "ghost", className: `capitalize ${HEADER_BUTTON}` })}>
              <ExternalLink data-icon="inline-start" /> {kind}
            </a>
          ))}
        </>}
      />

      <ProfileDetails profile={profile} />

      <section>
        <SectionTitle title={t("nav.projects")} />
        {projects.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("profile.noProjectsOther")}</p>
        ) : (
          <div className="divide-y divide-border">
            {projects.map(p => <ProjectRow key={p.id} project={p} role={p.role} roleTitle={p.roleTitle} />)}
          </div>
        )}
      </section>

      <section>
        <SectionTitle title={t("profile.posts")} />
        {moments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("community.empty")}.</p>
        ) : (
          <div className="space-y-6">
            {moments.map(m => (
              <article key={m.id} className="border-l-[3px] border-primary pl-4">
                <p className="whitespace-pre-line">{m.content}</p>
                {m.media?.length > 0 && (
                  <div className="mt-3 max-w-sm overflow-hidden rounded-xl">
                    <MediaCarousel media={m.media} sizes="384px" />
                  </div>
                )}
                {m.createdAt?.toDate && (
                  <p className="mt-1.5 text-xs text-muted-foreground">{m.createdAt.toDate().toLocaleDateString(intlLocale(), { day: "numeric", month: "short", year: "numeric" })}</p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
