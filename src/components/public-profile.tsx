"use client";

// View: User Profile (Hybrid), as other students see it. Only the public doc and public
// collections are read: the Overview tab (projects led / joined, recent Moments). Tickets,
// the Private Vault and Settings exist only on the owner's own /profile page.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { collection, collectionGroup, doc, getDoc, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { GraduationCap, ExternalLink, UserPlus, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { PageMessage } from "@/components/page-header";
import { ProjectTile, EmptyNote } from "@/components/project-tile";
import { Badge } from "@/components/ui/badge";
import { StorageImage } from "@/components/storage-image";
import { MediaCarousel } from "@/components/media-carousel";
import { errorText } from "@/lib/errors";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = { id: string; [key: string]: any };

const LINK_BASES: Record<string, string> = {
  linkedin: "https://www.linkedin.com/in/",
  github: "https://github.com/",
  instagram: "https://instagram.com/",
  telegram: "https://t.me/",
};

// externalLinks hold either a full URL or a bare handle.
function linkHref(kind: string, value: string) {
  if (/^https?:\/\//i.test(value)) return value;
  return LINK_BASES[kind] + value.replace(/^@/, "");
}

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
        const p = await getDoc(doc(db, "projects", m.data().projectId || m.ref.parent.parent!.id));
        const pd = p.data();
        return pd && pd.approvalStatus === "Approved" ? { id: p.id, ...pd, role: m.data().role, roleTitle: m.data().roleTitle } : null;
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
      toast.error(errorText(e, "Could not update follow."));
    } finally {
      setFollowBusy(false);
    }
  };

  if (status === "loading") return <PageMessage>Loading profile…</PageMessage>;
  if (status === "unavailable" || !profile) {
    return (
      <div className="mx-auto max-w-md space-y-4 py-24 text-center">
        <h1 className="text-2xl font-bold">This account is unavailable</h1>
        <Link href="/community" className={buttonVariants({ variant: "outline" })}>Back to Community</Link>
      </div>
    );
  }

  const links = Object.entries((profile.externalLinks || {}) as Record<string, string>).filter(([k, v]) => v && LINK_BASES[k]);

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div className="flex flex-col items-center gap-6 rounded-3xl border border-border bg-card p-6 md:flex-row md:items-start md:p-8">
        <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 md:size-32">
          {profile.avatarUrl ? (
            <StorageImage src={profile.avatarUrl} alt="" size={128} priority />
          ) : (
            <span className="text-5xl font-bold text-primary">{(profile.fullName || profile.username || "?").charAt(0).toUpperCase()}</span>
          )}
        </div>

        <div className="w-full min-w-0 flex-1 space-y-4 text-center md:text-left">
          <div>
            <div className="flex flex-wrap items-center justify-center gap-2 md:justify-start">
              <h1 className="text-3xl font-bold tracking-tight md:text-4xl">{profile.fullName || profile.username}</h1>
              <Badge className={profile.isAvailableForProjects !== false ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground"}>
                {profile.isAvailableForProjects !== false ? "Open to projects" : "Busy"}
              </Badge>
            </div>
            {profile.username && <p className="mt-1 text-muted-foreground">@{profile.username}</p>}
            <p className="mt-1 text-sm text-muted-foreground">
              {profile.followersCount || 0} followers · {profile.followingCount || 0} following
            </p>
          </div>

          {profile.bio && <p className="max-w-xl text-foreground/80">{profile.bio}</p>}

          <div className="flex flex-wrap items-center justify-center md:justify-start gap-2">
            {profile.intendedMajor && <Badge variant="secondary"><GraduationCap data-icon="inline-start" /> {profile.intendedMajor}</Badge>}
            {profile.dreamUniversity && <Badge variant="secondary">Dream: {profile.dreamUniversity}</Badge>}
            {profile.skills?.map((s: string) => <Badge key={s} variant="outline">{s}</Badge>)}
            {profile.languages?.map((s: string) => <Badge key={s} variant="outline">{s}</Badge>)}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1 md:justify-start">
            <Button onClick={toggleFollow} disabled={followBusy} size="sm" variant={following ? "secondary" : "default"}>
              {following ? <><UserCheck data-icon="inline-start" /> Following</> : <><UserPlus data-icon="inline-start" /> Follow</>}
            </Button>
            {links.map(([kind, value]) => (
              <a key={kind} href={linkHref(kind, value)} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "ghost", size: "sm", className: "capitalize" })}>
                <ExternalLink data-icon="inline-start" /> {kind}
              </a>
            ))}
          </div>
        </div>
      </div>

      <ProjectSection title="Projects they lead" projects={led} empty="Not leading any projects yet." />
      <ProjectSection title="Projects they joined" projects={joined} empty="Hasn't joined any projects yet." />

      <section>
        <h2 className="mb-4 text-xl font-bold tracking-tight">Recent Moments</h2>
        {moments.length === 0 ? (
          <EmptyNote>No Moments yet.</EmptyNote>
        ) : (
          <div className="space-y-4">
            {moments.map(m => (
              <div key={m.id} className="rounded-2xl border border-border bg-card p-4">
                <p className="text-sm">{m.content}</p>
                {m.media?.length > 0 && (
                  <div className="mt-3 max-w-sm overflow-hidden rounded-xl">
                    <MediaCarousel media={m.media} sizes="384px" />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ProjectSection({ title, projects, empty }: { title: string; projects: Doc[]; empty: string }) {
  return (
    <section>
      <h2 className="mb-4 text-xl font-bold tracking-tight">{title}</h2>
      {projects.length === 0 ? (
        <EmptyNote>{empty}</EmptyNote>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {projects.map(p => <ProjectTile key={p.id} project={p} subtitle={p.roleTitle} />)}
        </div>
      )}
    </section>
  );
}
