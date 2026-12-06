"use client";

import { useState, useEffect, useRef, useCallback, createContext, useContext } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { MessageSquare, Clock, MoreHorizontal, PenSquare, Share2, Send, Users, Flag, UserPlus, ImageIcon, Plus, Trash2, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PersonAvatar } from "@/components/person-avatar";
import { ProjectLogo } from "@/components/project-tile";
import { FilterChips } from "@/components/category-filter";
import { timeAgo } from "@/lib/time";
import { type DocumentData, collection, collectionGroup, query, orderBy, onSnapshot, doc, limit, startAfter, QueryDocumentSnapshot, getDocs, where, getDoc, documentId, Timestamp } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { MultiImageUpload } from "@/components/image-upload";
import { MediaCarousel } from "@/components/media-carousel";
import { loadForYouPool } from "@/lib/for-you";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import Link from "next/link";
import { toast } from "sonner";
import { confirmAction } from "@/components/app-dialogs";
import type { AnyDoc } from "@/lib/types";
import { errorText } from "@/lib/errors";
import { postTypeName, postHref, COMMUNITY_SECTIONS, COMMUNITY_TYPES } from "@/lib/post-types";
import { useRouter, useSearchParams } from "next/navigation";
import { t } from "@/i18n/translate";
import { SectionTitle } from "@/components/section-title";
import { LikeButton } from "@/components/vote-control";
import { useBlockedIds } from "@/lib/people";
import { PostEventCard } from "@/components/post-event-card";
import { SearchSelect } from "@/components/search-select";
import { useNow } from "@/lib/use-now";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface PostData { id: string; [key: string]: any }

// Lets a card (edit, close) update the post in the feed without refetching.
export const PostUpdateContext = createContext<(id: string, changes: Partial<PostData>) => void>(() => {});

/** The Community feed: posts (with photos) and "Looking for". */
export function CommunityFeed() {
  const { user } = useAuth();
  const blocked = useBlockedIds(); // posts by people I blocked are hidden
  const router = useRouter();
  const searchParams = useSearchParams();
  // Latest first: with a small community, Trending keeps the same early posts on top.
  const [activeSort, setActiveSort] = useState("latest");
  const section = COMMUNITY_SECTIONS.find(s => s.slug === searchParams.get("section")) || COMMUNITY_SECTIONS[1];
  const activeTab: string = section.tab;
  const setSection = (slug: string) => router.replace(`/community?section=${slug}`, { scroll: false });
  const [posts, setPosts] = useState<PostData[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  // The composer, opened from the share bar (with a type picked) or the phone button.
  const defaultType = activeTab === "Collab" ? "Collab" : "Moment";
  // /community?compose=1[&type=Collab][&as=clubId] opens the composer straight away: the sidebar's
  // Create → Post, or a club's Manage page → "Post a Looking for" (as the club). App pages render only
  // in the browser, after sign-in, so the address can be read when the page starts.
  const [asked] = useState(() => {
    const q = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
    return q.get("compose") === "1" ? { type: q.get("type") === "Collab" ? "Collab" : "Moment", as: q.get("as") || undefined } : null;
  });
  const [composer, setComposer] = useState<{ open: boolean; type: string }>(() => asked ? { open: true, type: asked.type } : { open: false, type: defaultType });
  const composeAs = asked?.as;

  const observerTarget = useRef<HTMLDivElement>(null);
  const forYouPool = useRef<PostData[] | null>(null);
  const forYouOffset = useRef(0);

  const fetchPosts = useCallback(async (isNextPage = false) => {
    if (loading || (!hasMore && isNextPage)) return;
    setLoading(true);

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let newPosts: any[];
      let pageFull = false;
      if (activeTab === "foryou") {
        // Personalized Feed: build and rank the candidate pool once, then page through it.
        if (!isNextPage || !forYouPool.current) {
          forYouPool.current = (user ? await loadForYouPool(user.uid, user.userData || {}) : [])
            .filter(p => COMMUNITY_TYPES.includes(p.postType));
        }
        const offset = isNextPage ? forYouOffset.current : 0;
        newPosts = forYouPool.current.slice(offset, offset + 20);
        forYouOffset.current = offset + newPosts.length;
        pageFull = forYouOffset.current < forYouPool.current.length;
      } else {
        // Public feeds only ever ask for visible posts: the rules refuse any query that could return
        // quarantined content (held posts are shown only to their author, on their profile).
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let q = query(collection(db, "posts"), where("isDeleted", "==", false), where("isQuarantined", "==", false)) as any;
        q = activeTab === "all"
          ? query(q, where("postType", "in", COMMUNITY_TYPES))
          : query(q, where("postType", "==", activeTab));
        // Trending reads the precomputed trendingScore (posts that must not trend have none);
        // Latest is strictly chronological. Both page 20 at a time with a cursor.
        q = activeSort === "trending"
          ? query(q, orderBy("trendingScore", "desc"), orderBy("createdAt", "desc"), limit(20))
          : query(q, orderBy("createdAt", "desc"), limit(20));
        if (isNextPage && lastDoc) q = query(q, startAfter(lastDoc));
        const snap = await getDocs(q);
        newPosts = snap.docs.map(d => ({ id: d.id, ...(d.data() as object) }));
        setLastDoc((snap.docs[snap.docs.length - 1] as QueryDocumentSnapshot) || null);
        pageFull = snap.docs.length === 20;
      }

      if (isNextPage) {
        // Scores shift between page loads, so the same post can come back: de-duplicate by id.
        setPosts(prev => [...prev, ...newPosts.filter(p => !prev.some(x => x.id === p.id))]);
      } else {
        setPosts(newPosts);
      }
      setHasMore(pageFull);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [activeSort, activeTab, lastDoc, loading, hasMore, user]);

  // A new sort, section or account starts the list over (while rendering, before the first page loads).
  const feedKey = `${activeSort}|${activeTab}|${user?.uid || ""}`;
  const [shownKey, setShownKey] = useState(feedKey);
  if (feedKey !== shownKey) {
    setShownKey(feedKey);
    setLastDoc(null);
    setHasMore(true);
    setPosts([]);
  }
  useEffect(() => {
    const t = setTimeout(() => fetchPosts(false), 0);
    return () => clearTimeout(t);
    // fetchPosts changes with every page (lastDoc); including it would reload page 1 in a loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSort, activeTab, user]);

  useEffect(() => {
    const target = observerTarget.current;
    if (!target) return;

    const observer = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting && hasMore && !loading) {
        fetchPosts(true);
      }
    }, { threshold: 0.1 });

    observer.observe(target);
    return () => observer.unobserve(target);
  }, [fetchPosts, hasMore, loading]);

  const handleFlag = async (postId: string) => {
    if (!user) return toast.error(t("eventForm.signIn"));
    if (!await confirmAction({ title: t("community.reportPostTitle"), description: t("community.reportBody"), confirmLabel: t("eventInsights.report"), destructive: true })) return;
    try {
      // One report per student per post (rate limited); flagCount is maintained server-side
      await httpsCallable(functions, "reportContent")({ targetType: "Post", postId, reason: "Inappropriate content" });
      toast.success(t("eventInsights.reported"));
    } catch (e) {
      toast.error(errorText(e, t("community.reportPostFailed")));
    }
  };

  const updatePost = (id: string, changes: Partial<PostData>) => setPosts(prev => prev.map(p => p.id === id ? { ...p, ...changes } : p));

  return (
    // Wide screens: the feed, and beside it what's being discussed and who's looking for teammates.
    <div className="mx-auto max-w-2xl lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,42rem)_17rem] lg:justify-between lg:gap-12">
    <div className="relative min-w-0 space-y-6">
      <PageHeader title={t("nav.community")} description={t("community.description")} />

      {/* Share something: opens the composer, already on the type you picked */}
      <div className="flex items-center gap-3 rounded-2xl border border-border p-2.5 pl-3.5">
        <PersonAvatar name={user?.displayName || user?.username} src={user?.photoURL} size={36} />
        <button type="button" onClick={() => setComposer({ open: true, type: defaultType })}
          className="min-w-0 flex-1 truncate py-2 text-left text-sm text-muted-foreground transition-colors hover:text-foreground">
          {t("community.sharePrompt")}
        </button>
        <div className="hidden items-center gap-0.5 sm:flex">
          {([["Moment", ImageIcon], ["Collab", Users]] as const).map(([type, Icon]) => (
            <Button key={type} variant="ghost" size="sm" onClick={() => setComposer({ open: true, type })} className="text-muted-foreground hover:text-foreground">
              <Icon data-icon="inline-start" /> {postTypeName(type)}
            </Button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <FilterChips label={t("community.sectionLabel")} value={section.slug} onChange={setSection}
          options={COMMUNITY_SECTIONS.map(s => ({ value: s.slug, label: t(`community.section.${s.tab}`) }))} />
        {/* For You is ranked by forYouScore, so it has no sort */}
        {activeTab !== "foryou" && (
          <Tabs value={activeSort} onValueChange={(v) => setActiveSort(String(v))}>
            <TabsList>
              <TabsTrigger value="latest">{t("community.latest")}</TabsTrigger>
              <TabsTrigger value="trending">{t("community.trending")}</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </div>
      <p className="-mt-3 text-sm text-muted-foreground">{t(`community.sectionHint.${section.tab}`)}</p>

      <div>
        <PostUpdateContext.Provider value={updatePost}>
          <div className="divide-y divide-border">
            {posts.filter((post) => !blocked.has(post.authorId)).map((post) => (
              <FeedPost key={post.id} post={post} onFlag={() => handleFlag(post.id)} />
            ))}
          </div>
        </PostUpdateContext.Provider>
        {loading && (
          <div className="space-y-4 py-6">
            {[1, 2].map(i => <div key={i} className="h-32 animate-pulse rounded-2xl bg-secondary" />)}
          </div>
        )}
        {!loading && posts.length === 0 && (
          <EmptyState
            title={activeTab === "foryou" ? t("community.emptyForYou") : t("community.empty")}
            description={activeTab === "foryou" ? t("community.emptyForYouHint") : t("community.emptyHint")}
          />
        )}
        <div ref={observerTarget} className="h-10" />
      </div>

      {/* Phones: a button to post that stays in reach */}
      <Button size="icon-lg" aria-label={t("community.createPost")} onClick={() => setComposer({ open: true, type: defaultType })}
        className="fixed right-5 bottom-24 z-30 size-14 rounded-2xl shadow-lg shadow-primary/30 md:hidden">
        <Plus className="size-6" />
      </Button>
      <CreatePostModal open={composer.open} initialType={composer.type} initialAs={composeAs} onOpenChange={(open) => setComposer(c => ({ ...c, open }))} />
      <DeepLinkedPost />
    </div>
    <aside className="hidden lg:block">
      <div className="sticky top-6 space-y-10">
        <OpenLookingFor />
      </div>
    </aside>
    </div>
  );
}

// The newest "Looking for" posts that are still open, each opening like it does in the feed.
function OpenLookingFor() {
  const [posts, setPosts] = useState<PostData[] | null>(null);
  const blocked = useBlockedIds();
  useEffect(() => {
    getDocs(query(collection(db, "posts"), where("isDeleted", "==", false), where("isQuarantined", "==", false),
      where("postType", "==", "Collab"), orderBy("createdAt", "desc"), limit(10)))
      .then((snap) => setPosts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PostData)
        .filter((p) => p.collabStatus === "Open" && !(p.expiresAt && p.expiresAt.toMillis() < Date.now())).slice(0, 3)))
      .catch(() => setPosts([]));
  }, []);
  if (!posts || posts.length === 0) return null;
  return (
    <section>
      <SectionTitle title={t("community.section.Collab")} href="/community?section=looking-for" link={t("dashboard.seeAll")} />
      <div className="divide-y divide-border">
        {posts.filter((p) => !blocked.has(p.authorId)).map((p) => (
          <SinglePostModal key={p.id} post={p}>
            <button type="button" className="group block w-full py-3 text-left first:pt-0">
              <span className="line-clamp-2 text-sm font-semibold leading-snug transition-colors group-hover:text-primary">{p.title}</span>
              <span className="mt-1 block truncate text-sm text-muted-foreground">{p.authorName}</span>
            </button>
          </SinglePostModal>
        ))}
      </div>
    </section>
  );
}

// Subcomponents
// Community posts get likes (no dislikes) and comments; "Looking for" gets applications.
function FeedPost({ post, onFlag }: { post: PostData, onFlag: () => void }) {
  if (post.isDeleted) return null; // deleted by its author from this page
  if (post.postType === "Moment") return <MomentCard post={post} onFlag={onFlag} />;
  if (post.postType === "Collab") return <CollabCard post={post} onFlag={onFlag} />;
  return null;
}

function MomentCard({ post, onFlag }: { post: PostData, onFlag: () => void }) {
  return (
    <article className="space-y-2.5 py-4 first:pt-0">
      <PostHeader post={post} onFlag={onFlag} />
      {post.content && <ClampedText text={post.content} lines={3} />}
      {post.media && post.media.length > 0 && (
        <div className="max-w-sm overflow-hidden rounded-2xl">
          <MediaCarousel media={post.media} sizes="384px" shape="square" />
        </div>
      )}
      {post.eventId && <PostEventCard eventId={post.eventId} />}
      <PostActions post={post} />
    </article>
  );
}

function CollabCard({ post, onFlag }: { post: PostData, onFlag: () => void }) {
  const now = useNow();
  const { user } = useAuth();
  const [pitch, setPitch] = useState("");
  const [applying, setApplying] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  // Review state
  const [applicants, setApplicants] = useState<AnyDoc[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);

  const updatePost = useContext(PostUpdateContext);
  const isAuthor = user?.uid === post.authorId;
  // A club's post: any of the club's officers reviews applicants and can close it.
  const [clubOfficer, setClubOfficer] = useState(false);
  useEffect(() => {
    if (!user || !post.linkedProjectId || isAuthor) return;
    getDoc(doc(db, `projects/${post.linkedProjectId}/members`, user.uid))
      .then((m) => setClubOfficer(m.exists() && m.data().role === "Leader")).catch(() => {});
  }, [user, post.linkedProjectId, isAuthor]);
  const canManage = isAuthor || clubOfficer;
  const isExpired = post.expiresAt && new Date(post.expiresAt.toDate()) < new Date();
  // The expiry job runs every 15 minutes, so the timestamp also closes it right away.
  const status: "Open" | "Closed" | "Expired" = post.collabStatus === "Closed" ? "Closed"
    : post.collabStatus === "Expired" || isExpired ? "Expired" : "Open";
  const hoursLeft = post.expiresAt ? Math.max(0, Math.round((post.expiresAt.toDate().getTime() - now) / 3600e3)) : null;

  const handleClose = async () => {
    if (!await confirmAction({ title: t("community.closeTitle"), description: t("community.closeBody"), confirmLabel: t("community.closePost"), destructive: true })) return;
    try {
      await httpsCallable(functions, "closeCollab")({ postId: post.id });
      updatePost(post.id, { collabStatus: "Closed" });
      toast.success(t("community.closed"));
    } catch (e) {
      toast.error(errorText(e, t("community.closeFailed")));
    }
  };

  const handleApply = async () => {
    if (!user) return toast.error(t("eventForm.signIn"));

    // Hint only; applyToCollab enforces the 60% gate with the server-computed profileCompletion
    if ((user?.userData?.profileCompletion || 0) < 60) {
      return toast.error(t("community.needProfile"));
    }

    setApplying(true);
    try {
      await httpsCallable(functions, "applyToCollab")({ postId: post.id, pitch });
      toast.success(t("community.applied"));
      setModalOpen(false);
      setPitch("");
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setApplying(false);
    }
  };

  const loadApplicants = async () => {
    setReviewOpen(true);
    const snap = await getDocs(query(collection(db, `posts/${post.id}/applicants`)));
    // Name and avatar come from the public profiles (30 per in-query)
    const ids = snap.docs.map(d => d.id);
    const profiles = new Map<string, DocumentData>();
    for (let i = 0; i < ids.length; i += 30) {
      const ps = await getDocs(query(collection(db, "users"), where(documentId(), "in", ids.slice(i, i + 30))));
      ps.docs.forEach(p => profiles.set(p.id, p.data()));
    }
    setApplicants(snap.docs.map(d => ({ id: d.id, ...d.data(), profile: profiles.get(d.id) || {} })));
  };

  const handleDecide = async (applicantId: string, decision: 'Accepted' | 'Declined') => {
    if (!user) return;
    try {
      const decideFn = httpsCallable(functions, 'decideCollabApplicant');
      await decideFn({ postId: post.id, applicantId, decision });
      toast.success(decision === "Accepted" ? t("community.applicantAccepted") : t("community.applicantDeclined"));
      loadApplicants();
    } catch (e) {
      toast.error(errorText(e, t("community.decideFailed")));
    }
  };

  return (
    <article className="py-4 first:pt-0">
      <PostHeader post={post} onFlag={onFlag} />
      <div className="mt-2.5 rounded-2xl border border-border p-4">
      <p className="text-xs font-bold tracking-wider text-primary uppercase">{t("postTypes.Collab")}</p>
      <div className="mt-1 mb-3">
        <h3 className="mb-1 font-brand text-lg leading-tight font-bold tracking-tight">{post.title}</h3>
        <ClampedText text={post.content} lines={3} className="text-sm text-foreground/80" />
      </div>

      {post.tags && post.tags.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {post.tags.map((tag: string) => (
            <span key={tag} className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">{tag}</span>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <div className={`flex items-center gap-2 text-sm font-semibold ${status === "Open" && hoursLeft !== null && hoursLeft < 6 ? "text-destructive" : status === "Open" ? "text-foreground" : "text-muted-foreground"}`}>
          <Clock className="w-4 h-4" />
          {status === "Open"
            ? (hoursLeft !== null && hoursLeft < 48 ? t("community.closesIn", { hours: hoursLeft }) : t("community.status.Open"))
            : `${t(`community.status.${status}`)}${canManage && post.applicantCount ? ` · ${t("community.toReview", { count: post.applicantCount })}` : ""}`}
        </div>

        {canManage ? (
          <div className="flex flex-wrap gap-2">
          {status === "Open" && (
            <Button size="sm" variant="outline" onClick={handleClose}>{t("community.closePost")}</Button>
          )}
          <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
            <DialogTrigger render={<Button size="sm" onClick={loadApplicants}>
                <Users data-icon="inline-start" /> {t("community.reviewApplicants")}
              </Button>} />
            <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="text-lg font-bold">{t("community.applicantsFor", { title: post.title })}</DialogTitle>
              </DialogHeader>
              <div className="divide-y divide-border">
                {applicants.length === 0 && <p className="py-4 text-sm text-muted-foreground">{t("community.noApplicants")}</p>}
                {applicants.map(app => (
                  <div key={app.id} className="space-y-3 py-4">
                    <div className="flex items-center gap-3">
                      <PersonAvatar name={app.profile.fullName || app.profile.username} src={app.profile.avatarUrl} size={36} />
                      <div>
                        <p className="leading-tight font-semibold">{app.profile.fullName || app.profile.username || t("project.student")}</p>
                        <Link href={`/profile/${app.id}`} className="text-xs font-semibold text-primary hover:underline">{t("community.viewProfile")}</Link>
                      </div>
                    </div>
                    <p className="border-l-[3px] border-primary pl-3 text-sm">{app.pitch}</p>
                    <div className="flex items-center justify-between">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${app.status === "Accepted" ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground"}`}>{t(`community.applicantStatus.${app.status === "Accepted" || app.status === "Declined" ? app.status : "Pending"}`)}</span>
                      {(!app.status || app.status === 'Pending') && (
                        <div className="space-x-2">
                          <Button size="sm" variant="outline" onClick={() => handleDecide(app.id, 'Declined')} className="text-destructive">{t("manage.decline")}</Button>
                          <Button size="sm" onClick={() => handleDecide(app.id, 'Accepted')}>{t("manage.accept")}</Button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </DialogContent>
          </Dialog>
          </div>
        ) : (
          <Dialog open={modalOpen} onOpenChange={setModalOpen}>
            <DialogTrigger render={<Button size="sm" disabled={status !== "Open"} className="disabled:opacity-50">
                {status === "Open" ? t("community.interested") : t("community.status.Closed")}
              </Button>} />
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="text-lg font-bold">{t("community.connectWith", { name: post.authorName })}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-2">
                <p className="text-sm text-muted-foreground">{t("community.pitchHint")}</p>
                <Textarea value={pitch} onChange={e=>setPitch(e.target.value)} maxLength={280} className="min-h-[120px] resize-none" placeholder={t("community.pitchPlaceholder")} />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={()=>setModalOpen(false)}>{t("common.cancel")}</Button>
                  <Button onClick={handleApply} disabled={applying || !pitch}>
                    {t("project.sendRequest")}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </div>
      </div>
    </article>
  );
}

export function PostHeader({ post, onFlag, onDeleted }: { post: PostData, onFlag: () => void, onDeleted?: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const { user } = useAuth();
  const isAuthor = user?.uid === post.authorId;
  const updatePost = useContext(PostUpdateContext);

  // The author takes their own post or thread down (deletePost); it leaves the list at once.
  const handleDelete = async () => {
    setMenuOpen(false);
    if (!await confirmAction({ title: t("community.deletePostTitle"), description: t("community.deletePostBody"), confirmLabel: t("thread.delete"), destructive: true })) return;
    try {
      await httpsCallable(functions, "deletePost")({ postId: post.id });
      toast.success(t("community.postDeleted"));
      if (onDeleted) onDeleted(); else updatePost(post.id, { isDeleted: true });
    } catch (e) {
      toast.error(errorText(e, t("thread.deleteFailed")));
    }
  };

  const handleFollow = async () => {
    if (!user) return toast.error(t("eventForm.signIn"));
    try {
      const res = await httpsCallable<object, { following: boolean }>(functions, "toggleFollow")(
        post.authorType === "Project" && post.linkedProjectId
          ? { targetId: post.linkedProjectId, targetType: "project" }
          : { targetId: post.authorId, targetType: "user" });
      toast.success(res.data.following ? t("community.nowFollowing", { name: post.authorName }) : t("community.unfollowed", { name: post.authorName }));
    } catch {
      toast.error(t("project.followFailed"));
    }
  };

  const isProject = post.authorType === "Project";
  const menuItem = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors [&_svg]:size-4";
  return (
    <div className="flex items-center gap-3">
      {isProject
        ? <ProjectLogo project={{ name: post.authorName, logoUrl: post.authorAvatar }} size={34} />
        : <PersonAvatar name={post.authorName} src={post.authorAvatar} size={34} />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {post.authorType === "User" && post.authorName !== "Deleted user" ? (
            <Link href={`/profile/${post.authorId}`} className="text-sm leading-tight font-semibold hover:underline">{post.authorName}</Link>
          ) : isProject && post.linkedProjectId ? (
            <Link href={`/clubs/${post.linkedProjectId}`} className="text-sm leading-tight font-semibold hover:underline">{post.authorName}</Link>
          ) : (
            <p className="text-sm leading-tight font-semibold">{post.authorName}</p>
          )}
          {isProject && (
            <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">{t("projectInsights.project")}</span>
          )}
          {post.authorType === "User" && post.authorLeaderOf && (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{t("community.leads", { project: post.authorLeaderOf })}</span>
          )}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {postTypeName(post.postType)}
          {post.createdAt?.toDate ? ` · ${timeAgo(post.createdAt.toDate())}` : ""}
          {post.editedAt ? ` · ${t("community.edited")}` : ""}
        </p>
        {post.isQuarantined && (
          <p className="mt-1 text-xs font-semibold text-primary">{t("community.heldPost")}</p>
        )}
      </div>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger render={<Button variant="ghost" size="icon" aria-label={t("eventPage.moreActions")} className="ml-auto text-muted-foreground"><MoreHorizontal className="size-5" /></Button>} />
        <PopoverContent align="end" className="w-60 p-1">
          {isAuthor ? (
            <>
              <button type="button" onClick={() => { setEditOpen(true); setMenuOpen(false); }} className={`${menuItem} hover:bg-muted`}>
                <PenSquare /> {t("community.editPost")}
              </button>
              <button type="button" onClick={handleDelete} className={`${menuItem} text-destructive hover:bg-destructive/10`}>
                <Trash2 /> {t("community.deletePost")}
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => { handleFollow(); setMenuOpen(false); }} className={`${menuItem} hover:bg-muted`}>
                <UserPlus /> <span className="truncate">{t("community.followToggle", { name: post.authorName })}</span>
              </button>
              <button type="button" onClick={() => { onFlag(); setMenuOpen(false); }} className={`${menuItem} text-destructive hover:bg-destructive/10`}>
                <Flag /> {t("community.reportPost")}
              </button>
            </>
          )}
        </PopoverContent>
      </Popover>
      {isAuthor && <EditPostDialog post={post} open={editOpen} onOpenChange={setEditOpen} />}
    </div>
  );
}

// Notification links (mentions, replies, Collab requests) point at /community?post={id}: open that
// post here (old SUgram threads too).
function DeepLinkedPost() {
  const [post, setPost] = useState<PostData | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("post");
    if (!id) return;
    getDoc(doc(db, "posts", id))
      .then(snap => {
        if (!snap.exists() || snap.data().isDeleted) return;
        setPost({ id: snap.id, ...snap.data() });
      })
      .catch(() => toast.error(t("community.postUnavailable")));
  }, []);
  return post ? <SinglePostModal key={post.id} post={post} defaultOpen /> : null;
}

// Long text cut to a few lines with "Show more", so one long post doesn't fill the screen.
export function ClampedText({ text, lines, className = "" }: { text?: string; lines: 3 | 4; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el && !expanded) setOverflows(el.scrollHeight > el.clientHeight + 1);
  }, [text, expanded]);
  return (
    <div>
      <p ref={ref} className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${expanded ? "" : lines === 3 ? "line-clamp-3" : "line-clamp-4"} ${className}`}>
        <MentionText text={text} />
      </p>
      {(overflows || expanded) && (
        <button type="button" onClick={() => setExpanded((e) => !e)} className="mt-0.5 text-sm font-semibold text-muted-foreground hover:text-foreground">
          {expanded ? t("community.showLess") : t("community.showMore")}
        </button>
      )}
    </div>
  );
}

// @handle -> link to the vanity profile URL (Flow: @Mentions, 4. Rich Text Rendering). Same charset as
// usernames; trailing dots are punctuation, not part of the handle.
export function MentionText({ text }: { text?: string }) {
  const parts = String(text || "").split(/(@[a-zA-Z0-9_.]{3,20})/g);
  return (
    <>
      {parts.map((part, i) => {
        const handle = part.startsWith("@") ? part.slice(1).replace(/\.+$/, "") : "";
        if (handle.length < 3) return <span key={i}>{part}</span>;
        const rest = part.slice(1 + handle.length);
        return <span key={i}><Link href={`/@${handle.toLowerCase()}`} className="text-primary font-semibold hover:underline">@{handle}</Link>{rest}</span>;
      })}
    </>
  );
}

// Edits run through editPost (screened like new posts; media and type stay as published).
function EditPostDialog({ post, open, onOpenChange }: { post: PostData, open: boolean, onOpenChange: (o: boolean) => void }) {
  const updatePost = useContext(PostUpdateContext);
  const [title, setTitle] = useState(post.title || "");
  const [content, setContent] = useState(post.content || "");
  const [tagsStr, setTagsStr] = useState((post.tags || []).join(", "));
  const [saving, setSaving] = useState(false);

  const hasTitle = post.postType === "Collab" || post.postType === "SUgram";
  const bodyOptional = (post.postType === "SUgram" && !!title.trim()) || (post.postType === "Moment" && post.media?.length > 0);
  const save = async () => {
    setSaving(true);
    try {
      const tags = tagsStr.split(",").map((t: string) => t.trim()).filter(Boolean);
      const res = await httpsCallable<object, { quarantined: boolean }>(functions, "editPost")({ postId: post.id, title, content, tags });
      updatePost(post.id, { title, content, tags, isQuarantined: res.data.quarantined });
      toast.success(res.data.quarantined ? t("community.savedHeld") : t("community.updated"));
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, t("community.saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold">{t("community.editPost")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {hasTitle && (
            <Input value={title} onChange={e => setTitle(e.target.value)} maxLength={150} placeholder={t("eventForm.title")} aria-label={t("eventForm.title")} />
          )}
          <Textarea value={content} onChange={e => setContent(e.target.value)} maxLength={10000} className="min-h-[140px]" />
          <Input value={tagsStr} onChange={e => setTagsStr(e.target.value)} placeholder={t("community.tagsPlaceholder")} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
            <Button onClick={save} disabled={saving || (!content.trim() && !bodyOptional) || (post.postType === "Collab" && !title.trim())}>
              {saving ? t("common.saving") : t("community.save")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PostActions({ post }: { post: PostData }) {
  return (
    <div className="-ml-2 flex items-center gap-1">
      <LikeButton post={post} />
      <SinglePostModal post={post}>
        <Button variant="ghost" size="sm" aria-label={t("community.comments")} className="text-muted-foreground hover:text-foreground">
          <MessageSquare data-icon="inline-start" /> {post.commentCount ? post.commentCount : t("community.comment")}
        </Button>
      </SinglePostModal>
      <Button variant="ghost" size="icon-sm" aria-label={t("community.copyLink")} className="ml-auto text-muted-foreground hover:text-foreground"
        onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(`${window.location.origin}${postHref(post)}`); toast.success(t("community.linkCopied")); }}>
        <Share2 />
      </Button>
    </div>
  );
}

// Thread Modal
function SinglePostModal({ post, children, defaultOpen = false }: { post: PostData, children?: React.ReactNode, defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const blocked = useBlockedIds();
  const [comments, setComments] = useState<AnyDoc[]>([]);
  const [commentText, setCommentText] = useState("");
  const [replyTo, setReplyTo] = useState<{id: string, name: string} | null>(null);
  const { user } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);
  // Comments shown right away while the server checks and saves them.
  const [pending, setPending] = useState<AnyDoc[]>([]);
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  // Editing one of your own comments in place.
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    if (!open) return;
    const commentsRef = collection(db, `posts/${post.id}/comments`);
    // Everyone sees visible comments; authors also see their own held (quarantined) comments,
    // which the rules only allow through a query scoped to the author.
    let visible: AnyDoc[] = [];
    let ownHeld: AnyDoc[] = [];
    const publish = () => setComments(
      [...visible, ...ownHeld].sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0)));

    const unsubVisible = onSnapshot(
      query(commentsRef, where("isDeleted", "==", false), where("isQuarantined", "==", false), orderBy("createdAt", "asc")),
      snap => { visible = snap.docs.map(d => ({ id: d.id, ...d.data() })); publish(); });
    const unsubOwn = user ? onSnapshot(
      query(commentsRef, where("authorId", "==", user.uid), where("isQuarantined", "==", true)),
      snap => { ownHeld = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter((c: AnyDoc) => !c.isDeleted); publish(); })
      : () => {};
    return () => { unsubVisible(); unsubOwn(); };
  }, [open, post.id, user]);

  // The comment appears at once (marked "Sending…") and the box clears; a second Enter or tap while
  // it's on its way does nothing. If it fails, the text comes back into the box.
  const handleSend = async () => {
    const text = commentText.trim();
    if (!user || !text || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    const tempId = `pending-${Date.now()}`;
    const target = replyTo;
    setPending((p) => [...p, { id: tempId, authorName: user.displayName || t("community.you"), authorAvatar: user.photoURL, content: text, parentId: target?.id || null, parentName: target?.name || null, _pending: true }]);
    setCommentText("");
    setReplyTo(null);
    try {
      await httpsCallable(functions, "createComment")({
        postId: post.id,
        content: text,
        parentId: target ? target.id : null,
        parentName: target ? target.name : null,
      });
    } catch (e) {
      setCommentText((current) => current || text);
      setReplyTo((current) => current || target);
      toast.error(errorText(e, t("community.commentFailed")));
    } finally {
      setPending((p) => p.filter((c) => c.id !== tempId));
      sendingRef.current = false;
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const handleCommentFlag = async (commentId: string) => {
    if (!user) return toast.error(t("eventForm.signIn"));
    if (!await confirmAction({ title: t("eventInsights.reportTitle"), description: t("community.reportBody"), confirmLabel: t("eventInsights.report"), destructive: true })) return;
    try {
      await httpsCallable(functions, "reportContent")({ targetType: "Comment", postId: post.id, commentId, reason: "Inappropriate content" });
      toast.success(t("eventInsights.reported"));
    } catch (e) {
      toast.error(errorText(e, t("eventInsights.reportFailed")));
    }
  };

  const saveEdit = async () => {
    const text = editing?.text.trim();
    if (!editing || !text || savingEdit) return;
    setSavingEdit(true);
    try {
      const res = await httpsCallable<object, { quarantined: boolean }>(functions, "editComment")({ postId: post.id, commentId: editing.id, content: text });
      setEditing(null);
      if (res.data.quarantined) toast.info(t("community.commentSavedHeld"));
    } catch (e) {
      toast.error(errorText(e, t("community.saveFailed")));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCommentDelete = async (commentId: string) => {
    if (!await confirmAction({ title: t("community.deleteCommentTitle"), description: t("community.deletePostBody"), confirmLabel: t("thread.delete"), destructive: true })) return;
    try {
      await httpsCallable(functions, "deleteComment")({ postId: post.id, commentId });
      toast.success(t("community.commentDeleted"));
    } catch (e) {
      toast.error(errorText(e, t("thread.deleteFailed")));
    }
  };

  const handleReplyClick = (c: AnyDoc) => {
    setReplyTo({ id: c.id, name: c.authorName });
    if (inputRef.current) inputRef.current.focus();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {children && <DialogTrigger render={children as React.ReactElement} />}
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="sticky top-0 z-10 flex flex-row items-center justify-between border-b border-border bg-card/90 p-4 backdrop-blur-md">
          <DialogTitle className="text-lg font-bold">{postTypeName(post.postType)}</DialogTitle>
        </DialogHeader>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          <div className="space-y-3 border-b border-border pb-5">
            <PostHeader post={post} onFlag={() => {}} />
            {post.title && <p className="font-brand text-lg font-bold tracking-tight">{post.title}</p>}
            {post.media?.length > 0 && (
              <div className="overflow-hidden rounded-2xl">
                <MediaCarousel media={post.media} sizes="(max-width: 640px) 100vw, 576px" />
              </div>
            )}
            {post.content && <p className="whitespace-pre-wrap"><MentionText text={post.content} /></p>}
          </div>

          <div className="space-y-4">
            {comments.length === 0 && pending.length === 0 && <p className="text-center text-sm text-muted-foreground">{t("community.noComments")}</p>}
            {[...comments, ...pending].filter(c => !blocked.has(c.authorId)).map(c => (
              <div key={c.id} id={`comment-${c.id}`} className={`flex gap-3 transition-opacity ${c.parentId ? "ml-8" : ""} ${c._pending ? "opacity-60" : ""}`}>
                <PersonAvatar name={c.authorName} src={c.authorAvatar} size={32} />
                <div className="min-w-0 flex-1">
                  {editing?.id === c.id ? (
                    <div className="space-y-2">
                      <Textarea value={editing.text} onChange={(e) => setEditing({ id: c.id, text: e.target.value })} maxLength={2000} autoFocus
                        aria-label={t("community.editComment")} className="min-h-[80px] text-sm"
                        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setEditing(null); } }} />
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>{t("common.cancel")}</Button>
                        <Button size="sm" onClick={saveEdit} loading={savingEdit} disabled={!editing.text.trim() || editing.text.trim() === c.content}>{t("community.save")}</Button>
                      </div>
                    </div>
                  ) : (
                  <div className="inline-block max-w-full rounded-2xl rounded-tl-md bg-secondary px-3.5 py-2.5">
                    <p className="mb-0.5 text-sm font-semibold">{c.authorName}</p>
                    {c.parentName && (
                      <span className="mr-1 text-xs font-semibold text-primary">@{c.parentName}</span>
                    )}
                    <span className="text-sm wrap-break-word"><MentionText text={c.content} /></span>
                    {c.isQuarantined && (
                      <span className="block text-xs font-bold text-primary mt-1">{t("community.heldComment")}</span>
                    )}
                  </div>
                  )}
                  {c._pending ? (
                    <p className="mt-1 ml-2 text-xs font-medium text-muted-foreground">{t("project.sending")}</p>
                  ) : editing?.id === c.id ? null : (
                  <div className="mt-1 ml-1 flex items-center gap-3 text-xs font-semibold text-muted-foreground">
                    <button className="hover:text-foreground transition-colors" onClick={() => handleReplyClick(c)}>{t("community.reply")}</button>
                    {c.editedAt && <span className="font-medium">{t("community.edited")}</span>}
                    {user && c.authorId === user.uid ? (
                      <span className="ml-auto flex items-center gap-3">
                        <button className="hover:text-foreground transition-colors" onClick={() => setEditing({ id: c.id, text: c.content || "" })}>{t("community.editComment")}</button>
                        <button className="hover:text-destructive transition-colors" onClick={() => handleCommentDelete(c.id)}>{t("thread.delete")}</button>
                      </span>
                    ) : (
                      <button onClick={() => handleCommentFlag(c.id)} className="hover:text-destructive transition-colors ml-auto flex items-center gap-1"><Flag className="w-3 h-3" /> {t("eventInsights.report")}</button>
                    )}
                  </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2 border-t border-border bg-card p-4">
          {replyTo && (
            <div className="flex w-max items-center justify-between rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold">
              <span>{t("community.replyingTo", { name: replyTo.name })}</span>
              <button onClick={() => setReplyTo(null)} aria-label={t("community.cancelReply")} className="ml-2 text-muted-foreground hover:text-foreground">✕</button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Input ref={inputRef} value={commentText} onChange={e=>setCommentText(e.target.value)} placeholder={t("community.commentPlaceholder")} aria-label={t("community.commentAria")} maxLength={2000} className="flex-1"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); handleSend(); } }} />
            <Button onClick={handleSend} size="icon" aria-label={t("community.sendComment")} loading={sending} disabled={!commentText.trim() && !sending} className="size-11 shrink-0">
              <Send />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// The composer: who posts, what kind of post, then the content for that kind.
function CreatePostModal({ open, initialType, initialAs, onOpenChange }: { open: boolean; initialType: string; initialAs?: string; onOpenChange: (open: boolean) => void }) {
  const { user } = useAuth();
  const [postType, setPostType] = useState(initialType);
  // Each opening starts on the type it was opened with.
  const openedAs = open ? initialType : null;
  const [lastOpenedAs, setLastOpenedAs] = useState(openedAs);
  if (openedAs !== lastOpenedAs) {
    setLastOpenedAs(openedAs);
    if (openedAs) setPostType(openedAs);
  }
  const [authorType, setAuthorType] = useState("User");
  // An event to attach (shown as a card with Register): upcoming live events.
  const [eventId, setEventId] = useState("");
  const [events, setEvents] = useState<{ id: string; title: string }[]>([]);
  useEffect(() => {
    if (!open) return;
    getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"), where("startDateTime", ">=", Timestamp.now()),
      orderBy("startDateTime", "asc"), limit(50)))
      .then((snap) => setEvents(snap.docs.filter((d) => d.data().status !== "Cancelled").map((d) => ({ id: d.id, title: String(d.data().title || "") }))))
      .catch(() => setEvents([]));
  }, [open]);

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [mediaUrls, setMediaUrls] = useState<string[]>([]);
  const [tagsStr, setTagsStr] = useState("");
  const [expiry, setExpiry] = useState("24h");
  const [loading, setLoading] = useState(false);
  const setOpen = onOpenChange;

  const [ledProjects, setLedProjects] = useState<AnyDoc[]>([]);

  useEffect(() => {
    if (!open || !user) return;
    // Identity select: Approved projects the user leads (derived from /members)
    const fetchProj = async () => {
      const memberships = await getDocs(query(collectionGroup(db, "members"), where("userId", "==", user.uid)));
      const ledIds = memberships.docs.filter(m => m.data().role === "Leader").map(m => m.data().projectId);
      const projects = await Promise.all(ledIds.map((id: string) => getDoc(doc(db, "projects", id))));
      const led = projects.filter(p => p.exists() && p.data().approvalStatus === "Approved").map(p => ({ id: p.id, name: p.data()!.name }));
      setLedProjects(led);
      // Opened from a club ("Post a Looking for" on its Manage page): post as that club.
      if (initialAs && led.some((p) => p.id === initialAs)) setAuthorType(initialAs);
    };
    fetchProj().catch(console.error);
  }, [open, user, initialAs]);

  const handlePost = async () => {
    if (!user) return toast.error(t("eventForm.signIn"));
    setLoading(true);
    try {
      // createPost screens the text, decides the author identity and sets every server field
      const res = await httpsCallable<Record<string, unknown>, { postId: string; quarantined: boolean }>(functions, "createPost")({
        postType,
        asProjectId: authorType === "User" ? null : authorType,
        title: postType === "Collab" ? title : "",
        content,
        media: postType === "Moment" ? mediaUrls.map(url => ({ url, aspectRatio: "4:5" })) : [],
        tags: postType === "Collab" ? tagsStr.split(",").map(t => t.trim()).filter(Boolean) : [],
        expiry: postType === "Collab" ? expiry : null,
        eventId: eventId || null,
      });
      if (res.data.quarantined) {
        toast.info(t("community.postHeld"));
      } else {
        toast.success(t("community.posted"));
      }
      setOpen(false);
      setContent("");
      setTitle("");
      setMediaUrls([]);
      setEventId("");
    } catch (e) {
      toast.error(errorText(e, t("eventPage.postFailed")));
    } finally {
      setLoading(false);
    }
  };

  const label = "text-sm font-semibold";
  const TYPES = [
    { value: "Moment", name: postTypeName("Moment"), icon: ImageIcon, hint: t("community.momentHint") },
    { value: "Collab", name: postTypeName("Collab"), icon: Users, hint: t("community.collabHint") },
  ];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold">{t("community.newPost")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-5 pt-1">
          <div role="radiogroup" aria-label={t("community.type")} className="grid grid-cols-2 gap-2">
            {TYPES.map(({ value, name, icon: Icon, hint }) => (
              <button key={value} type="button" role="radio" aria-checked={postType === value} onClick={() => setPostType(value)}
                className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors ${postType === value ? "border-primary bg-primary/5" : "border-border hover:border-foreground/30"}`}>
                <Icon className={`size-5 ${postType === value ? "text-primary" : "text-muted-foreground"}`} />
                <span className="text-sm font-semibold">{name}</span>
                <span className="hidden text-xs leading-snug text-muted-foreground sm:block">{hint}</span>
              </button>
            ))}
          </div>

          {ledProjects.length > 0 && (
            <div className="space-y-2">
              <label className={label}>{t("community.postAs")}</label>
              <Select value={authorType} onValueChange={v => v && setAuthorType(v)} items={{ User: t("community.yourself"), ...Object.fromEntries(ledProjects.map(p => [p.id, p.name])) }}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="User">{t("community.yourself")}</SelectItem>
                  {ledProjects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-3">
            {postType === "Moment" && (
              <>
                <Textarea value={content} onChange={e=>setContent(e.target.value)} placeholder={t("community.momentPlaceholder")} className="min-h-[110px] resize-none" />
                <MultiImageUpload value={mediaUrls} onChange={setMediaUrls} max={4} />
              </>
            )}

            {postType === "Collab" && (
              <>
                <Input value={title} onChange={e=>setTitle(e.target.value)} placeholder={t("community.collabTitlePlaceholder")} aria-label={t("eventForm.title")} />
                <Textarea value={content} onChange={e=>setContent(e.target.value)} placeholder={t("community.collabBodyPlaceholder")} className="min-h-[100px] resize-none" />
                <Input value={tagsStr} onChange={e=>setTagsStr(e.target.value)} placeholder={t("community.skillsPlaceholder")} aria-label={t("community.skills")} />
                <div className="flex items-center gap-3">
                  <label className={`${label} shrink-0`}>{t("community.openFor")}</label>
                  <Select value={expiry} onValueChange={v => v && setExpiry(v)} items={{ "24h": t("community.hours", { count: 24 }), "48h": t("community.hours", { count: 48 }), "1w": t("community.oneWeek"), "1m": t("community.oneMonth") }}>
                    <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="24h">{t("community.hours", { count: 24 })}</SelectItem>
                      <SelectItem value="48h">{t("community.hours", { count: 48 })}</SelectItem>
                      <SelectItem value="1w">{t("community.oneWeek")}</SelectItem>
                      <SelectItem value="1m">{t("community.oneMonth")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
          </div>

          {postType === "Moment" && events.length > 0 && (
            <div className="space-y-2">
              <label htmlFor="post-event" className={label}>{t("postEvent.attach")}</label>
              <div className="flex gap-2">
                <SearchSelect id="post-event" value={events.find((e) => e.id === eventId)?.title || ""} placeholder={t("postEvent.attachPlaceholder")}
                  options={events.map((e) => e.title)} onChange={(title) => setEventId(events.find((e) => e.title === title)?.id || "")} />
                {eventId && <Button variant="ghost" size="icon" aria-label={t("wizard.remove")} onClick={() => setEventId("")}><X /></Button>}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={()=>setOpen(false)}>{t("common.cancel")}</Button>
            <Button disabled={loading} onClick={handlePost}>
              {loading ? t("eventPage.posting") : t("community.post")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
