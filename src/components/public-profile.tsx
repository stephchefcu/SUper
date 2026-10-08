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
import { PageMessage, TITLE_CLASS } from "@/components/page-header";
import { ProjectLogo } from "@/components/project-tile";
import { PersonAvatar } from "@/components/person-avatar";
import { MediaCarousel } from "@/components/media-carousel";
import { errorText } from "@/lib/errors";
import { profileLinkHref } from "@/lib/links";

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
        <Link href="/community" className={buttonVariants({ variant: "outline" })}>Back to community</Link>
      </div>
    );
  }

  const links = Object.entries((profile.externalLinks || {}) as Record<string, string>)
    .map(([kind, value]) => [kind, typeof value === "string" ? profileLinkHref(kind, value) : null] as const)
    .filter((l): l is readonly [string, string] => !!l[1]);

  const name = profile.fullName || profile.username;
  const projects = [...led, ...joined];
  const followers: number = profile.followersCount || 0;
  const details: [string, string[]][] = ([
    ["Wants to study", profile.intendedMajor ? [profile.intendedMajor] : []],
    ["Dream university", profile.dreamUniversity ? [profile.dreamUniversity] : []],
    ["Skills", profile.skills || []],
    ["Languages", profile.languages || []],
  ] as [string, string[]][]).filter(([, v]) => v.length > 0);

  return (
    <div className="mx-auto max-w-4xl space-y-10">
      {/* Header on ruby, with the handle set huge behind it */}
      <section className="relative isolate overflow-hidden rounded-3xl bg-primary p-6 text-primary-foreground md:p-8">
        <span aria-hidden className="absolute -right-[0.04em] -bottom-[0.3em] -z-10 font-brand text-[clamp(96px,22vw,210px)] leading-none font-bold tracking-[-0.06em] whitespace-nowrap text-white/[0.08] select-none">
          {profile.username}
        </span>
        <div className="flex flex-col gap-6 md:flex-row md:items-center">
          <PersonAvatar name={name} src={profile.avatarUrl} size={112} className="border-4 border-white text-4xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className={`text-3xl leading-tight md:text-4xl ${TITLE_CLASS}`}>{name}</h1>
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${profile.isAvailableForProjects !== false ? "bg-white text-success" : "bg-white/15 text-white"}`}>
                {profile.isAvailableForProjects !== false ? "Open to projects" : "Busy"}
              </span>
            </div>
            {profile.username && <p className="text-white/75">@{profile.username}</p>}
            {profile.bio && <p className="max-w-xl text-white/90">{profile.bio}</p>}
            {(projects.length > 0 || followers > 0) && (
              <p className="flex gap-5 pt-1 text-sm text-white/75">
                {projects.length > 0 && <span><b className="mr-1 font-brand text-lg text-white">{projects.length}</b>{projects.length === 1 ? "project" : "projects"}</span>}
                {followers > 0 && <span><b className="mr-1 font-brand text-lg text-white">{followers}</b>{followers === 1 ? "follower" : "followers"}</span>}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 md:flex-col md:items-stretch">
            <Button onClick={toggleFollow} disabled={followBusy} className={following ? "bg-white/15 text-white hover:bg-white/25" : "bg-white text-primary hover:bg-white/90"}>
              {following ? <><UserCheck data-icon="inline-start" /> Following</> : <><UserPlus data-icon="inline-start" /> Follow</>}
            </Button>
            {links.map(([kind, href]) => (
              <a key={kind} href={href} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "ghost", className: "text-white capitalize hover:bg-white/15 hover:text-white" })}>
                <ExternalLink data-icon="inline-start" /> {kind}
              </a>
            ))}
          </div>
        </div>
      </section>

      {details.length > 0 && (
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-[160px_minmax(0,1fr)]">
          {details.map(([label, values]) => (
            <div key={label} className="contents">
              <dt className="text-sm text-muted-foreground sm:pt-1">{label}</dt>
              <dd className="flex flex-wrap gap-1.5">
                {values.map((v) => <span key={v} className="rounded-full bg-secondary px-3 py-1 text-sm font-medium">{v}</span>)}
              </dd>
            </div>
          ))}
        </dl>
      )}

      <section>
        <h2 className="mb-4 text-lg font-bold tracking-tight">Projects</h2>
        {projects.length === 0 ? (
          <p className="text-sm text-muted-foreground">Not in any projects yet.</p>
        ) : (
          <div className="divide-y divide-border">
            {projects.map(p => (
              <Link key={p.id} href={`/projects/${p.id}`} className="group flex items-center gap-3.5 py-3 first:pt-0">
                <ProjectLogo project={p} size={44} />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate font-semibold transition-colors group-hover:text-primary">{p.name}</span>
                  <span className="block truncate text-sm text-muted-foreground">{p.category}</span>
                </span>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${p.role === "Leader" ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"}`}>
                  {p.role === "Leader" ? "Leader" : p.roleTitle || "Member"}
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-4 text-lg font-bold tracking-tight">Moments</h2>
        {moments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Moments yet.</p>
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
                  <p className="mt-1.5 text-xs text-muted-foreground">{m.createdAt.toDate().toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
