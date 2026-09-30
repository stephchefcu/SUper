"use client";

// View: User Profile (Hybrid), as other students see it. Only the public doc and public
// collections are read: the Overview tab (projects led / joined, recent Moments). Tickets,
// the Private Vault and Settings exist only on the owner's own /profile page.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { collection, collectionGroup, doc, getDoc, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { Globe, ExternalLink, UserPlus, UserCheck, Activity } from "lucide-react";
import { toast } from "sonner";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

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
      toast.error((e as Error).message || "Could not update follow.");
    } finally {
      setFollowBusy(false);
    }
  };

  if (status === "loading") return <div className="text-center py-24 font-bold text-muted-foreground">Loading...</div>;
  if (status === "unavailable" || !profile) {
    return (
      <div className="max-w-md mx-auto text-center py-24 space-y-4">
        <h1 className="text-2xl font-black">This account is unavailable</h1>
        <Link href="/community"><Button variant="outline" className="rounded-2xl font-bold">Back to Community</Button></Link>
      </div>
    );
  }

  const links = Object.entries((profile.externalLinks || {}) as Record<string, string>).filter(([k, v]) => v && LINK_BASES[k]);

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-24">
      <div className="bg-white rounded-[2rem] border border-border p-6 md:p-10 flex flex-col md:flex-row gap-8 items-center md:items-start">
        <div className="w-32 h-32 md:w-40 md:h-40 rounded-full bg-secondary border-4 border-white shrink-0 flex items-center justify-center overflow-hidden">
          {profile.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={profile.avatarUrl} alt="" className="w-full h-full object-cover" />
          ) : (
            <span className="text-6xl font-black text-muted-foreground">{(profile.fullName || profile.username || "?").charAt(0).toUpperCase()}</span>
          )}
        </div>

        <div className="flex-1 text-center md:text-left w-full space-y-4">
          <div>
            <h1 className="text-3xl md:text-4xl font-black tracking-tight flex flex-wrap items-center justify-center md:justify-start gap-2">
              {profile.fullName || profile.username}
              <Badge className={`border-0 rounded-2xl text-xs font-bold px-2 py-0.5 ${profile.isAvailableForProjects !== false ? "bg-green-500/10 text-green-600" : "bg-secondary text-muted-foreground"}`}>
                {profile.isAvailableForProjects !== false ? "Open to projects" : "Busy"}
              </Badge>
            </h1>
            {profile.username && <p className="text-muted-foreground font-bold text-lg mt-1">@{profile.username}</p>}
            <p className="text-sm text-muted-foreground font-medium mt-1">
              {profile.followersCount || 0} followers · {profile.followingCount || 0} following
            </p>
          </div>

          {profile.bio && <p className="text-foreground/80 font-medium max-w-xl text-left">{profile.bio}</p>}

          <div className="flex flex-wrap items-center justify-center md:justify-start gap-2">
            {profile.intendedMajor && <Badge variant="secondary" className="border-0 font-medium"><Globe className="w-3 h-3 mr-1" /> {profile.intendedMajor}</Badge>}
            {profile.dreamUniversity && <Badge variant="secondary" className="border-0 font-medium">Dream: {profile.dreamUniversity}</Badge>}
            {profile.skills?.map((s: string) => <Badge key={s} variant="outline" className="border-border font-medium">{s}</Badge>)}
            {profile.languages?.map((s: string) => <Badge key={s} variant="outline" className="border-border font-medium text-primary">{s}</Badge>)}
          </div>

          <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 pt-2">
            <Button onClick={toggleFollow} disabled={followBusy} size="sm" className={`rounded-2xl font-bold btn-spring ${following ? "bg-secondary text-foreground hover:bg-secondary/80" : "bg-foreground text-background"}`}>
              {following ? <><UserCheck className="w-4 h-4 mr-2" /> Following</> : <><UserPlus className="w-4 h-4 mr-2" /> Follow</>}
            </Button>
            {links.map(([kind, value]) => (
              <a key={kind} href={linkHref(kind, value)} target="_blank" rel="noopener noreferrer">
                <Button variant="outline" size="sm" className="rounded-2xl font-bold btn-spring capitalize"><ExternalLink className="w-4 h-4 mr-2" /> {kind}</Button>
              </a>
            ))}
          </div>
        </div>
      </div>

      <ProjectSection title="Projects they lead" projects={led} empty="Not leading any projects yet." />
      <ProjectSection title="Projects they joined" projects={joined} empty="Hasn't joined any projects yet." />

      <section>
        <h2 className="text-xl font-bold mb-4 flex items-center"><Activity className="w-5 h-5 mr-2" /> Recent Moments</h2>
        {moments.length === 0 ? (
          <div className="bg-white border border-border rounded-3xl p-8 text-center">
            <p className="text-muted-foreground font-bold">No Moments yet.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {moments.map(m => (
              <div key={m.id} className="bg-white border border-border p-4 rounded-3xl">
                <p className="text-sm font-medium">{m.content}</p>
                {m.media?.[0]?.url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={m.media[0].url} alt={m.media[0].altText || ""} loading="lazy" className="mt-3 rounded-2xl max-h-80 object-cover" />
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
      <h2 className="text-xl font-bold mb-4">{title}</h2>
      {projects.length === 0 ? (
        <div className="bg-white border border-border rounded-3xl p-8 text-center">
          <p className="text-muted-foreground font-bold">{empty}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {projects.map(p => (
            <Link key={p.id} href={`/projects/${p.id}`}>
              <div className="bg-white p-6 rounded-3xl border border-border hover:border-primary transition-colors h-full flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-secondary shrink-0 overflow-hidden">
                  {p.logoUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.logoUrl} alt="" className="w-full h-full object-cover" />
                  )}
                </div>
                <div>
                  <h3 className="font-bold">{p.name}</h3>
                  <p className="text-xs font-bold text-muted-foreground uppercase">{p.roleTitle || p.category}</p>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
