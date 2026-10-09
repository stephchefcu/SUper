"use client";

import { useState, useEffect, useRef, useCallback, createContext, useContext } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { MessageSquare, Heart, Clock, MoreHorizontal, ArrowBigUp, ArrowBigDown, PenSquare, Share2, Send, Users, Flag, UserPlus, ImageIcon, Plus } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PersonAvatar } from "@/components/person-avatar";
import { ProjectLogo } from "@/components/project-tile";
import { FilterChips } from "@/components/category-filter";
import { timeAgo } from "@/lib/time";
import { type DocumentData, collection, collectionGroup, query, orderBy, onSnapshot, doc, setDoc, serverTimestamp, limit, startAfter, QueryDocumentSnapshot, getDocs, where, getDoc, writeBatch, documentId, deleteDoc } from "firebase/firestore";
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
import { postTypeName, COMMUNITY_SECTIONS } from "@/lib/post-types";
import { StorageImage } from "@/components/storage-image";
import { useRouter, useSearchParams } from "next/navigation";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface PostData { id: string; [key: string]: any }

// Lets a card (edit, close) update the post in the feed without refetching.
const PostUpdateContext = createContext<(id: string, changes: Partial<PostData>) => void>(() => {});

const COMMUNITY_TYPES = ["SUgram", "Collab"];

/** The Community feed (`space="community"`) and the SUgram photo space (`space="sugram"`). */
export function CommunityFeed({ space }: { space: "community" | "sugram" }) {
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isSugram = space === "sugram";
  // Latest first: with a small community, Trending keeps the same early posts on top.
  const [activeSort, setActiveSort] = useState("latest");
  const section = COMMUNITY_SECTIONS.find(s => s.slug === searchParams.get("section")) || COMMUNITY_SECTIONS[1];
  const activeTab: string = isSugram ? "Moment" : section.tab;
  const setSection = (slug: string) => router.replace(`/community?section=${slug}`, { scroll: false });
  const [posts, setPosts] = useState<PostData[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  // The composer, opened from the share bar (with a type picked) or the phone button.
  const defaultType = isSugram ? "Moment" : activeTab === "Collab" ? "Collab" : "SUgram";
  const [composer, setComposer] = useState<{ open: boolean; type: string }>({ open: false, type: defaultType });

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
          forYouPool.current = user ? await loadForYouPool(user.uid, user.userData || {}) : [];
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

      // Posts show right away; the student's own votes (one read per post, in parallel) fill in after.
      const withoutVotes = newPosts.map(p => ({ ...p, myVote: 0 }));
      if (isNextPage) {
        // Scores shift between page loads, so the same post can come back: de-duplicate by id.
        setPosts(prev => [...prev, ...withoutVotes.filter(p => !prev.some(x => x.id === p.id))]);
      } else {
        setPosts(withoutVotes);
      }
      setHasMore(pageFull);
      setLoading(false);

      if (user && newPosts.length > 0) {
        const votes = await Promise.all(newPosts.map(async (p) => {
          const vSnap = await getDoc(doc(db, `posts/${p.id}/votes`, user.uid));
          return [p.id, vSnap.exists() ? vSnap.data().value : 0] as const;
        }));
        const byId = new Map(votes.filter(([, v]) => v));
        if (byId.size) setPosts(prev => prev.map(p => byId.has(p.id) ? { ...p, myVote: byId.get(p.id) } : p));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [activeSort, activeTab, lastDoc, loading, hasMore, user]);

  useEffect(() => {
    setLastDoc(null);
    setHasMore(true);
    setPosts([]);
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

  const voting = useRef(new Set<string>());
  const handleVote = async (postId: string, delta: number) => {
    if (!user) return toast.error("Sign in first.");
    const post = posts.find(p => p.id === postId);
    if (!post || voting.current.has(postId)) return;
    voting.current.add(postId);

    const currentVote = post.myVote || 0;
    const batch = writeBatch(db);
    const voteRef = doc(db, `posts/${postId}/votes`, user.uid);

    if (currentVote === delta) {
      // Removing vote (unlike/un-downvote)
      const newUpvotes = delta === 1 ? -1 : 0;
      const newDownvotes = delta === -1 ? -1 : 0;

      setPosts(posts.map(p => p.id === postId ? {
        ...p, upvotes: (p.upvotes || 0) + newUpvotes, downvotes: (p.downvotes || 0) + newDownvotes, myVote: 0
      } : p));

      batch.delete(voteRef);
    } else {
      // Changing vote or new vote
      const newUpvotes = delta === 1 ? 1 : (currentVote === 1 ? -1 : 0);
      const newDownvotes = delta === -1 ? 1 : (currentVote === -1 ? -1 : 0);

      setPosts(posts.map(p => p.id === postId ? {
        ...p, upvotes: (p.upvotes || 0) + newUpvotes, downvotes: (p.downvotes || 0) + newDownvotes, myVote: delta
      } : p));

      batch.set(voteRef, { userId: user.uid, value: delta, createdAt: serverTimestamp() });
    }
    try {
      await batch.commit();
    } catch {
      setPosts(prev => prev.map(p => p.id === postId ? { ...p, upvotes: post.upvotes, downvotes: post.downvotes, myVote: currentVote } : p));
      toast.error("Couldn't save your vote. Try again.");
    } finally {
      voting.current.delete(postId);
    }
  };

  const handleFlag = async (postId: string) => {
    if (!user) return toast.error("Sign in first.");
    if (!await confirmAction({ title: "Report this post?", description: "An admin reviews it. Thanks for keeping SUper safe.", confirmLabel: "Report", destructive: true })) return;
    try {
      // One report per student per post (rate limited); flagCount is maintained server-side
      await httpsCallable(functions, "reportContent")({ targetType: "Post", postId, reason: "Inappropriate content" });
      toast.success("Reported. An admin will review it.");
    } catch (e) {
      toast.error(errorText(e, "Failed to report post."));
    }
  };

  const updatePost = (id: string, changes: Partial<PostData>) => setPosts(prev => prev.map(p => p.id === id ? { ...p, ...changes } : p));

  return (
    <div className={`relative mx-auto space-y-6 ${isSugram ? "max-w-4xl" : "max-w-2xl"}`}>
      {isSugram ? (
        <PageHeader title="SUgram" description="Photos from students and projects: events, meetups, things you made."
          actions={<Button onClick={() => setComposer({ open: true, type: "Moment" })} className="hidden md:inline-flex"><ImageIcon data-icon="inline-start" /> Share a photo</Button>} />
      ) : (
        <PageHeader title="Community" description="Discussions and teammate requests from students and projects." />
      )}

      {/* Share something: opens the composer, already on the type you picked */}
      {!isSugram && (
        <div className="flex items-center gap-3 rounded-2xl border border-border p-2.5 pl-3.5">
          <PersonAvatar name={user?.displayName || user?.username} src={user?.photoURL} size={36} />
          <button type="button" onClick={() => setComposer({ open: true, type: defaultType })}
            className="min-w-0 flex-1 truncate py-2 text-left text-sm text-muted-foreground transition-colors hover:text-foreground">
            Ask something or find teammates…
          </button>
          <div className="hidden items-center gap-0.5 sm:flex">
            {([["SUgram", MessageSquare], ["Collab", Users]] as const).map(([type, Icon]) => (
              <Button key={type} variant="ghost" size="sm" onClick={() => setComposer({ open: true, type })} className="text-muted-foreground hover:text-foreground">
                <Icon data-icon="inline-start" /> {postTypeName(type)}
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {!isSugram && (
          <FilterChips label="Section" value={section.slug} onChange={setSection}
            options={COMMUNITY_SECTIONS.map(s => ({ value: s.slug, label: s.label }))} />
        )}
        {/* For You is ranked by forYouScore, so it has no sort */}
        {activeTab !== "foryou" && (
          <Tabs value={activeSort} onValueChange={(v) => setActiveSort(String(v))}>
            <TabsList>
              <TabsTrigger value="latest">Latest</TabsTrigger>
              <TabsTrigger value="trending">Trending</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </div>
      {!isSugram && <p className="-mt-3 text-sm text-muted-foreground">{section.hint}</p>}

      <div>
        <PostUpdateContext.Provider value={updatePost}>
          {isSugram ? (
            <div className="grid grid-cols-3 gap-1 sm:gap-2">
              {posts.map((post) => <PhotoTile key={post.id} post={post} onVote={(d) => handleVote(post.id, d)} />)}
            </div>
          ) : (
            <div className="divide-y divide-border">
              {posts.map((post) => (
                <FeedPost key={post.id} post={post} onVote={(d) => handleVote(post.id, d)} onFlag={() => handleFlag(post.id)} />
              ))}
            </div>
          )}
        </PostUpdateContext.Provider>
        {loading && (
          isSugram ? (
            <div className="grid grid-cols-3 gap-1 py-2 sm:gap-2">
              {[1, 2, 3].map(i => <div key={i} className="aspect-square animate-pulse rounded-xl bg-secondary" />)}
            </div>
          ) : (
            <div className="space-y-4 py-6">
              {[1, 2].map(i => <div key={i} className="h-32 animate-pulse rounded-2xl bg-secondary" />)}
            </div>
          )
        )}
        {!loading && posts.length === 0 && (
          <EmptyState
            title={isSugram ? "No photos yet" : activeTab === "foryou" ? "Nothing for you yet" : "No posts yet"}
            description={isSugram ? "Share a photo from something you did." : activeTab === "foryou" ? "Follow people and projects, and their posts show up here." : "Be the first to start something."}
          />
        )}
        <div ref={observerTarget} className="h-10" />
      </div>

      {/* Phones: a button to post that stays in reach */}
      <Button size="icon-lg" aria-label={isSugram ? "Share a photo" : "Create post"} onClick={() => setComposer({ open: true, type: defaultType })}
        className="fixed right-5 bottom-24 z-30 size-14 rounded-2xl shadow-lg shadow-primary/30 md:hidden">
        <Plus className="size-6" />
      </Button>
      <CreatePostModal open={composer.open} initialType={composer.type} onOpenChange={(open) => setComposer(c => ({ ...c, open }))} />
      <DeepLinkedPost />
    </div>
  );
}

// A SUgram photo in the grid: the first picture, square; opens the post with its comments.
function PhotoTile({ post, onVote }: { post: PostData; onVote: (d: number) => void }) {
  const first = post.media?.[0]?.url as string | undefined;
  const count = post.media?.length || 0;
  return (
    <SinglePostModal post={post} onVote={onVote}>
      <button type="button" aria-label={post.content ? `Photo: ${String(post.content).slice(0, 80)}` : "Open photo"}
        className="group relative block aspect-square w-full overflow-hidden rounded-xl bg-secondary">
        {first ? (
          <StorageImage src={first} alt="" sizes="(max-width: 640px) 33vw, 300px" className="transition-transform duration-300 group-hover:scale-105" />
        ) : (
          <span className="flex size-full items-center p-3 text-left text-sm text-muted-foreground line-clamp-4">{post.content}</span>
        )}
        {count > 1 && (
          <span className="absolute top-2 right-2 rounded-full bg-black/55 px-1.5 py-0.5 text-[11px] font-semibold text-white tabular-nums">1/{count}</span>
        )}
      </button>
    </SinglePostModal>
  );
}

// Subcomponents
function FeedPost({ post, onVote, onFlag }: { post: PostData, onVote: (d: number) => void, onFlag: () => void }) {
  if (post.postType === "Moment") return <MomentCard post={post} onVote={onVote} onFlag={onFlag} />;
  if (post.postType === "Collab") return <CollabCard post={post} onVote={onVote} onFlag={onFlag} />;
  if (post.postType === "SUgram") return <SUgramCard post={post} onVote={onVote} onFlag={onFlag} />;
  return null;
}

function MomentCard({ post, onVote, onFlag }: { post: PostData, onVote: (d: number) => void, onFlag: () => void }) {
  return (
    <article className="space-y-2.5 py-4 first:pt-0">
      <PostHeader post={post} onFlag={onFlag} />
      {post.content && <ClampedText text={post.content} lines={3} />}
      {post.media && post.media.length > 0 && (
        <div className="max-w-sm overflow-hidden rounded-2xl">
          <MediaCarousel media={post.media} sizes="384px" />
        </div>
      )}
      <PostActions post={post} onVote={onVote} />
    </article>
  );
}

function CollabCard({ post, onFlag }: { post: PostData, onVote: (d: number) => void, onFlag: () => void }) {
  const { user } = useAuth();
  const [pitch, setPitch] = useState("");
  const [applying, setApplying] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  // Review state
  const [applicants, setApplicants] = useState<AnyDoc[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);

  const updatePost = useContext(PostUpdateContext);
  const isAuthor = user?.uid === post.authorId;
  const isExpired = post.expiresAt && new Date(post.expiresAt.toDate()) < new Date();
  // The expiry job runs every 15 minutes, so the timestamp also closes it right away.
  const status: "Open" | "Closed" | "Expired" = post.collabStatus === "Closed" ? "Closed"
    : post.collabStatus === "Expired" || isExpired ? "Expired" : "Open";
  const hoursLeft = post.expiresAt ? Math.max(0, Math.round((post.expiresAt.toDate().getTime() - Date.now()) / 3600e3)) : null;

  const handleClose = async () => {
    if (!await confirmAction({ title: "Close this post?", description: "No new applications will come in. You can still review the ones you have.", confirmLabel: "Close post", destructive: true })) return;
    try {
      await httpsCallable(functions, "closeCollab")({ postId: post.id });
      updatePost(post.id, { collabStatus: "Closed" });
      toast.success("Post closed.");
    } catch (e) {
      toast.error(errorText(e, "Could not close the post."));
    }
  };

  const handleApply = async () => {
    if (!user) return toast.error("Sign in first.");

    // Hint only; applyToCollab enforces the 60% gate with the server-computed profileCompletion
    if ((user?.userData?.profileCompletion || 0) < 60) {
      return toast.error("Complete your profile to at least 60% to apply to “Looking for” posts.");
    }

    setApplying(true);
    try {
      await httpsCallable(functions, "applyToCollab")({ postId: post.id, pitch });
      toast.success("Application sent!");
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
      toast.success(`Applicant ${decision}!`);
      loadApplicants();
    } catch (e) {
      toast.error(errorText(e, "Failed to update applicant."));
    }
  };

  return (
    <article className="py-4 first:pt-0">
      <PostHeader post={post} onFlag={onFlag} />
      <div className="mt-2.5 rounded-2xl border border-border p-4">
      <p className="text-xs font-bold tracking-wider text-primary uppercase">Looking for</p>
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
            ? (hoursLeft !== null && hoursLeft < 48 ? `Closes in ${hoursLeft}h` : "Open")
            : `${status}${isAuthor && post.applicantCount ? ` · ${post.applicantCount} applicants to review` : ""}`}
        </div>

        {isAuthor ? (
          <div className="flex flex-wrap gap-2">
          {status === "Open" && (
            <Button size="sm" variant="outline" onClick={handleClose}>Close post</Button>
          )}
          <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
            <DialogTrigger render={<Button size="sm" onClick={loadApplicants}>
                <Users data-icon="inline-start" /> Review applicants
              </Button>} />
            <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="text-lg font-bold">Applicants for {post.title}</DialogTitle>
              </DialogHeader>
              <div className="divide-y divide-border">
                {applicants.length === 0 && <p className="py-4 text-sm text-muted-foreground">No applicants yet.</p>}
                {applicants.map(app => (
                  <div key={app.id} className="space-y-3 py-4">
                    <div className="flex items-center gap-3">
                      <PersonAvatar name={app.profile.fullName || app.profile.username} src={app.profile.avatarUrl} size={36} />
                      <div>
                        <p className="leading-tight font-semibold">{app.profile.fullName || app.profile.username || "Student"}</p>
                        <Link href={`/profile/${app.id}`} className="text-xs font-semibold text-primary hover:underline">View profile</Link>
                      </div>
                    </div>
                    <p className="border-l-[3px] border-primary pl-3 text-sm">{app.pitch}</p>
                    <div className="flex items-center justify-between">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${app.status === "Accepted" ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground"}`}>{app.status || "Pending"}</span>
                      {(!app.status || app.status === 'Pending') && (
                        <div className="space-x-2">
                          <Button size="sm" variant="outline" onClick={() => handleDecide(app.id, 'Declined')} className="text-destructive">Decline</Button>
                          <Button size="sm" onClick={() => handleDecide(app.id, 'Accepted')}>Accept</Button>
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
                {status === "Open" ? "I'm interested" : "Closed"}
              </Button>} />
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="text-lg font-bold">Connect with {post.authorName}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-2">
                <p className="text-sm text-muted-foreground">Tell them in a few lines why you&apos;re a good fit.</p>
                <Textarea value={pitch} onChange={e=>setPitch(e.target.value)} maxLength={280} className="min-h-[120px] resize-none" placeholder="Short pitch…" />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={()=>setModalOpen(false)}>Cancel</Button>
                  <Button onClick={handleApply} disabled={applying || !pitch}>
                    Send request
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

function SUgramCard({ post, onVote, onFlag }: { post: PostData, onVote: (d: number) => void, onFlag: () => void }) {
  const myVote = post.myVote || 0;
  const netScore = (post.upvotes || 0) - (post.downvotes || 0);

  return (
    <article className="space-y-2 py-4 first:pt-0">
      <PostHeader post={post} onFlag={onFlag} />
      <ClampedText text={post.content} lines={4} className="text-[15px]" />
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-0.5 rounded-full bg-secondary p-0.5">
          <Button variant="ghost" size="icon" aria-label="Upvote" aria-pressed={myVote === 1} onClick={() => onVote(1)} className={`size-8 rounded-full hover:bg-background btn-spring ${myVote === 1 ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}>
            <ArrowBigUp className={`size-5 ${myVote === 1 ? "fill-primary text-primary" : ""}`} />
          </Button>
          <span className={`min-w-5 text-center text-sm font-bold tabular-nums ${myVote === 1 ? "text-primary" : ""}`}>{netScore}</span>
          <Button variant="ghost" size="icon" aria-label="Downvote" aria-pressed={myVote === -1} onClick={() => onVote(-1)} className={`size-8 rounded-full hover:bg-background btn-spring ${myVote === -1 ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}>
            <ArrowBigDown className={`size-5 ${myVote === -1 ? "fill-primary text-primary" : ""}`} />
          </Button>
        </div>
        <SinglePostModal post={post}>
          <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground">
            <MessageSquare data-icon="inline-start" /> {post.commentCount ? `${post.commentCount} ${post.commentCount === 1 ? "reply" : "replies"}` : "Reply"}
          </Button>
        </SinglePostModal>
      </div>
    </article>
  );
}

function PostHeader({ post, onFlag }: { post: PostData, onFlag: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const { user } = useAuth();
  const isAuthor = user?.uid === post.authorId;

  const handleFollow = async () => {
    if (!user) return toast.error("Sign in first.");
    try {
      const res = await httpsCallable<object, { following: boolean }>(functions, "toggleFollow")(
        post.authorType === "Project" && post.linkedProjectId
          ? { targetId: post.linkedProjectId, targetType: "project" }
          : { targetId: post.authorId, targetType: "user" });
      toast.success(res.data.following ? `Following ${post.authorName}` : `Unfollowed ${post.authorName}`);
    } catch {
      toast.error("Failed to follow");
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
            <Link href={`/projects/${post.linkedProjectId}`} className="text-sm leading-tight font-semibold hover:underline">{post.authorName}</Link>
          ) : (
            <p className="text-sm leading-tight font-semibold">{post.authorName}</p>
          )}
          {isProject && (
            <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">Project</span>
          )}
          {post.authorType === "User" && post.authorLeaderOf && (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">Leads {post.authorLeaderOf}</span>
          )}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {postTypeName(post.postType)}{post.createdAt?.toDate ? ` · ${timeAgo(post.createdAt.toDate())}` : ""}
        </p>
        {post.isQuarantined && (
          <p className="mt-1 text-xs font-semibold text-primary">Pending safety review. Only you can see it for now.</p>
        )}
      </div>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger render={<Button variant="ghost" size="icon" aria-label="More actions" className="ml-auto text-muted-foreground"><MoreHorizontal className="size-5" /></Button>} />
        <PopoverContent align="end" className="w-60 p-1">
          {isAuthor ? (
            <button type="button" onClick={() => { setEditOpen(true); setMenuOpen(false); }} className={`${menuItem} hover:bg-muted`}>
              <PenSquare /> Edit post
            </button>
          ) : (
            <>
              <button type="button" onClick={() => { handleFollow(); setMenuOpen(false); }} className={`${menuItem} hover:bg-muted`}>
                <UserPlus /> <span className="truncate">Follow or unfollow {post.authorName}</span>
              </button>
              <button type="button" onClick={() => { onFlag(); setMenuOpen(false); }} className={`${menuItem} text-destructive hover:bg-destructive/10`}>
                <Flag /> Report post
              </button>
            </>
          )}
        </PopoverContent>
      </Popover>
      {isAuthor && <EditPostDialog post={post} open={editOpen} onOpenChange={setEditOpen} />}
    </div>
  );
}

// Notification links (mentions, Collab requests) point at /community?post={id}: open that post.
function DeepLinkedPost() {
  const [post, setPost] = useState<PostData | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("post");
    if (!id) return;
    getDoc(doc(db, "posts", id))
      .then(snap => { if (snap.exists() && !snap.data().isDeleted) setPost({ id: snap.id, ...snap.data() }); })
      .catch(() => toast.error("That post is not available."));
  }, []);
  return post ? <SinglePostModal key={post.id} post={post} defaultOpen /> : null;
}

// Long text cut to a few lines with "Show more", so one long post doesn't fill the screen.
function ClampedText({ text, lines, className = "" }: { text?: string; lines: 3 | 4; className?: string }) {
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
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

// @handle -> link to the vanity profile URL (Flow: @Mentions, 4. Rich Text Rendering). Same charset as
// usernames; trailing dots are punctuation, not part of the handle.
function MentionText({ text }: { text?: string }) {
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

  const save = async () => {
    setSaving(true);
    try {
      const tags = tagsStr.split(",").map((t: string) => t.trim()).filter(Boolean);
      const res = await httpsCallable<object, { quarantined: boolean }>(functions, "editPost")({ postId: post.id, title, content, tags });
      updatePost(post.id, { title, content, tags, isQuarantined: res.data.quarantined });
      toast.success(res.data.quarantined ? "Saved. Your post is waiting for a safety review." : "Post updated.");
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, "Could not save your changes."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold">Edit post</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {post.postType === "Collab" && (
            <Input value={title} onChange={e => setTitle(e.target.value)} maxLength={150} placeholder="Title" />
          )}
          <Textarea value={content} onChange={e => setContent(e.target.value)} maxLength={10000} className="min-h-[140px]" />
          <Input value={tagsStr} onChange={e => setTagsStr(e.target.value)} placeholder="Tags, comma separated (max 5)" />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={save} disabled={saving || !content.trim() || (post.postType === "Collab" && !title.trim())}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PostActions({ post, onVote }: { post: PostData, onVote: (d: number) => void }) {
  const hasLiked = post.myVote === 1;
  const likes = post.upvotes || 0;
  return (
    <div className="-ml-2 flex items-center gap-1">
      <Button variant="ghost" size="sm" aria-label={hasLiked ? "Unlike" : "Like"} aria-pressed={hasLiked} onClick={() => onVote(1)}
        className={`btn-spring ${hasLiked ? "text-primary hover:text-primary" : "text-muted-foreground hover:text-foreground"}`}>
        <Heart data-icon="inline-start" className={hasLiked ? "fill-primary" : ""} /> {likes > 0 ? likes : "Like"}
      </Button>
      <SinglePostModal post={post}>
        <Button variant="ghost" size="sm" aria-label="Comments" className="text-muted-foreground hover:text-foreground">
          <MessageSquare data-icon="inline-start" /> {post.commentCount ? post.commentCount : "Comment"}
        </Button>
      </SinglePostModal>
      <Button variant="ghost" size="icon-sm" aria-label="Copy link to post" className="ml-auto text-muted-foreground hover:text-foreground"
        onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(`${window.location.origin}/${post.postType === "Moment" ? "sugram" : "community"}?post=${post.id}`); toast.success("Post link copied!"); }}>
        <Share2 />
      </Button>
    </div>
  );
}

// Thread Modal
function SinglePostModal({ post, children, defaultOpen = false, onVote }: { post: PostData, children?: React.ReactNode, defaultOpen?: boolean, onVote?: (d: number) => void }) {
  const [open, setOpen] = useState(defaultOpen);
  const [comments, setComments] = useState<AnyDoc[]>([]);
  const [commentText, setCommentText] = useState("");
  const [replyTo, setReplyTo] = useState<{id: string, name: string} | null>(null);
  const { user } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);
  // Comments shown right away while the server checks and saves them.
  const [pending, setPending] = useState<AnyDoc[]>([]);
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  // The viewer's comment votes: { value } plus the count seen when voting, for an instant update.
  const [myVotes, setMyVotes] = useState<Record<string, number>>({});
  const [voteBase, setVoteBase] = useState<Record<string, { up: number; down: number; dUp: number; dDown: number }>>({});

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

  // Load the viewer's votes for the comments on screen (once per comment).
  useEffect(() => {
    if (!user || !open) return;
    const missing = comments.filter((c) => !(c.id in myVotes));
    if (!missing.length) return;
    Promise.all(missing.map((c) => getDoc(doc(db, `posts/${post.id}/comments/${c.id}/votes`, user.uid)).catch(() => null)))
      .then((snaps) => setMyVotes((v) => {
        const next = { ...v };
        missing.forEach((c, i) => { next[c.id] = snaps[i]?.exists() ? snaps[i]!.data()!.value : 0; });
        return next;
      }));
  }, [comments, user, open, post.id, myVotes]);

  // The comment appears at once (marked "Sending…") and the box clears; a second Enter or tap while
  // it's on its way does nothing. If it fails, the text comes back into the box.
  const handleSend = async () => {
    const text = commentText.trim();
    if (!user || !text || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    const tempId = `pending-${Date.now()}`;
    const target = replyTo;
    setPending((p) => [...p, { id: tempId, authorName: user.displayName || "You", authorAvatar: user.photoURL, content: text, parentId: target?.id || null, parentName: target?.name || null, _pending: true }]);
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
      toast.error(errorText(e, "Couldn't post your comment. Try again."));
    } finally {
      setPending((p) => p.filter((c) => c.id !== tempId));
      sendingRef.current = false;
      setSending(false);
      inputRef.current?.focus();
    }
  };

  // Same behaviour as post votes: instant, and tapping your vote again removes it.
  const handleCommentVote = async (c: AnyDoc, val: number) => {
    if (!user) return toast.error("Sign in to vote.");
    const current = myVotes[c.id] || 0;
    const next = current === val ? 0 : val;
    const dUp = (next === 1 ? 1 : 0) - (current === 1 ? 1 : 0);
    const dDown = (next === -1 ? 1 : 0) - (current === -1 ? 1 : 0);
    setMyVotes((v) => ({ ...v, [c.id]: next }));
    setVoteBase((b) => ({ ...b, [c.id]: { up: c.upvotes || 0, down: c.downvotes || 0, dUp: (b[c.id]?.up === (c.upvotes || 0) ? b[c.id].dUp : 0) + dUp, dDown: (b[c.id]?.down === (c.downvotes || 0) ? b[c.id].dDown : 0) + dDown } }));
    try {
      const voteRef = doc(db, `posts/${post.id}/comments/${c.id}/votes`, user.uid);
      // onCommentVote applies the change to upvotes/downvotes server-side
      if (next === 0) await deleteDoc(voteRef);
      else await setDoc(voteRef, { userId: user.uid, value: next, createdAt: serverTimestamp() });
    } catch {
      setMyVotes((v) => ({ ...v, [c.id]: current }));
      setVoteBase((b) => { const n = { ...b }; delete n[c.id]; return n; });
      toast.error("Couldn't save your vote. Try again.");
    }
  };

  // Shown count: the server's, plus this viewer's change until the server count catches up.
  const shownUpvotes = (c: AnyDoc) => {
    const b = voteBase[c.id];
    return b && b.up === (c.upvotes || 0) ? (c.upvotes || 0) + b.dUp : (c.upvotes || 0);
  };

  const handleCommentFlag = async (commentId: string) => {
    if (!user) return toast.error("Sign in first.");
    if (!await confirmAction({ title: "Report this comment?", description: "An admin reviews it. Thanks for keeping SUper safe.", confirmLabel: "Report", destructive: true })) return;
    try {
      await httpsCallable(functions, "reportContent")({ targetType: "Comment", postId: post.id, commentId, reason: "Inappropriate content" });
      toast.success("Reported. An admin will review it.");
    } catch (e) {
      toast.error(errorText(e, "Failed to report comment."));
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
        <DialogHeader className="sticky top-0 z-10 flex flex-row items-center justify-between border-b border-border bg-background/90 p-4 backdrop-blur-md">
          <DialogTitle className="text-lg font-bold">{post.postType === "Moment" ? postTypeName("Moment") : "Thread"}</DialogTitle>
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
            {onVote && (
              <Button variant="ghost" size="sm" aria-label={post.myVote === 1 ? "Unlike" : "Like"} aria-pressed={post.myVote === 1} onClick={() => onVote(1)}
                className={`-ml-2 btn-spring ${post.myVote === 1 ? "text-primary hover:text-primary" : "text-muted-foreground hover:text-foreground"}`}>
                <Heart data-icon="inline-start" className={post.myVote === 1 ? "fill-primary" : ""} /> {(post.upvotes || 0) > 0 ? post.upvotes : "Like"}
              </Button>
            )}
          </div>

          <div className="space-y-4">
            {comments.length === 0 && pending.length === 0 && <p className="text-center text-sm text-muted-foreground">No comments yet. Start the conversation.</p>}
            {[...comments, ...pending].map(c => (
              <div key={c.id} id={`comment-${c.id}`} className={`flex gap-3 transition-opacity ${c.parentId ? "ml-8" : ""} ${c._pending ? "opacity-60" : ""}`}>
                <PersonAvatar name={c.authorName} src={c.authorAvatar} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="inline-block max-w-full rounded-2xl rounded-tl-md bg-secondary px-3.5 py-2.5">
                    <p className="mb-0.5 text-sm font-semibold">{c.authorName}</p>
                    {c.parentName && (
                      <span className="mr-1 text-xs font-semibold text-primary">@{c.parentName}</span>
                    )}
                    <span className="text-sm wrap-break-word"><MentionText text={c.content} /></span>
                    {c.isQuarantined && (
                      <span className="block text-xs font-bold text-primary mt-1">Pending safety review. Only you can see this.</span>
                    )}
                  </div>
                  {c._pending ? (
                    <p className="mt-1 ml-2 text-xs font-medium text-muted-foreground">Sending…</p>
                  ) : (
                  <div className="mt-1 ml-2 flex items-center gap-4 text-xs font-semibold text-muted-foreground">
                    <button className="hover:text-foreground transition-colors" onClick={() => handleReplyClick(c)}>Reply</button>
                    <div className="flex items-center gap-1">
                      <button onClick={() => handleCommentVote(c, 1)} aria-label="Upvote" aria-pressed={myVotes[c.id] === 1} className={`transition-colors hover:text-primary ${myVotes[c.id] === 1 ? "text-primary" : ""}`}><ArrowBigUp className={`w-4 h-4 ${myVotes[c.id] === 1 ? "fill-primary" : ""}`} /></button>
                      <span className={`tabular-nums ${myVotes[c.id] === 1 ? "text-primary" : ""}`}>{shownUpvotes(c)}</span>
                      <button onClick={() => handleCommentVote(c, -1)} aria-label="Downvote" aria-pressed={myVotes[c.id] === -1} className={`transition-colors hover:text-primary ${myVotes[c.id] === -1 ? "text-primary" : ""}`}><ArrowBigDown className={`w-4 h-4 ${myVotes[c.id] === -1 ? "fill-primary" : ""}`} /></button>
                    </div>
                    <button onClick={() => handleCommentFlag(c.id)} className="hover:text-destructive transition-colors ml-auto flex items-center gap-1"><Flag className="w-3 h-3" /> Report</button>
                  </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2 border-t border-border bg-background p-4">
          {replyTo && (
            <div className="flex w-max items-center justify-between rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold">
              <span>Replying to {replyTo.name}</span>
              <button onClick={() => setReplyTo(null)} className="ml-2 text-muted-foreground hover:text-foreground">✕</button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Input ref={inputRef} value={commentText} onChange={e=>setCommentText(e.target.value)} placeholder="Write a comment…" aria-label="Write a comment" maxLength={2000} className="flex-1"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); handleSend(); } }} />
            <Button onClick={handleSend} size="icon" aria-label="Send comment" loading={sending} disabled={!commentText.trim() && !sending} className="size-11 shrink-0">
              <Send />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// The composer: who posts, what kind of post, then the content for that kind.
function CreatePostModal({ open, initialType, onOpenChange }: { open: boolean; initialType: string; onOpenChange: (open: boolean) => void }) {
  const { user } = useAuth();
  const [postType, setPostType] = useState(initialType);
  useEffect(() => { if (open) setPostType(initialType); }, [open, initialType]);
  const [authorType, setAuthorType] = useState("User");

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
      setLedProjects(projects
        .filter(p => p.exists() && p.data().approvalStatus === "Approved")
        .map(p => ({ id: p.id, name: p.data()!.name })));
    };
    fetchProj().catch(console.error);
  }, [open, user]);

  const handlePost = async () => {
    if (!user) return toast.error("Please login first.");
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
      });
      if (res.data.quarantined) {
        toast.info("Your post is being reviewed by our safety team. It will appear in the feed once approved. You can see it on your profile.");
      } else {
        toast.success("Posted!");
      }
      setOpen(false);
      setContent("");
      setTitle("");
      setMediaUrls([]);
    } catch (e) {
      toast.error(errorText(e, "Couldn't post. Try again."));
    } finally {
      setLoading(false);
    }
  };

  const label = "text-sm font-semibold";
  const TYPES = [
    { value: "SUgram", name: postTypeName("SUgram"), icon: MessageSquare, hint: "Ask or discuss something" },
    { value: "Collab", name: postTypeName("Collab"), icon: Users, hint: "Find people for a project" },
    { value: "Moment", name: postTypeName("Moment"), icon: ImageIcon, hint: "Photos from something you did" },
  ];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold">New post</DialogTitle>
        </DialogHeader>
        <div className="space-y-5 pt-1">
          <div role="radiogroup" aria-label="Type" className="grid grid-cols-3 gap-2">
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
              <label className={label}>Post as</label>
              <Select value={authorType} onValueChange={v => v && setAuthorType(v)} items={{ User: "Yourself", ...Object.fromEntries(ledProjects.map(p => [p.id, p.name])) }}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="User">Yourself</SelectItem>
                  {ledProjects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-3">
            {postType === "Moment" && (
              <>
                <MultiImageUpload value={mediaUrls} onChange={setMediaUrls} max={4} />
                <Textarea value={content} onChange={e=>setContent(e.target.value)} placeholder="Write a caption…" className="resize-none" />
              </>
            )}

            {postType === "Collab" && (
              <>
                <Input value={title} onChange={e=>setTitle(e.target.value)} placeholder="What are you looking for? e.g. A designer for our app" aria-label="Title" />
                <Textarea value={content} onChange={e=>setContent(e.target.value)} placeholder="Details: the project, the work, the time it takes…" className="min-h-[100px] resize-none" />
                <Input value={tagsStr} onChange={e=>setTagsStr(e.target.value)} placeholder="Skills you need, comma separated" aria-label="Skills" />
                <div className="flex items-center gap-3">
                  <label className={`${label} shrink-0`}>Open for</label>
                  <Select value={expiry} onValueChange={v => v && setExpiry(v)} items={{ "24h": "24 hours", "48h": "48 hours", "1w": "1 week" }}>
                    <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="24h">24 hours</SelectItem>
                      <SelectItem value="48h">48 hours</SelectItem>
                      <SelectItem value="1w">1 week</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}

            {postType === "SUgram" && (
              <Textarea value={content} onChange={e=>setContent(e.target.value)} placeholder="Start a discussion…" className="min-h-[150px] resize-none" />
            )}
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={()=>setOpen(false)}>Cancel</Button>
            <Button disabled={loading} onClick={handlePost}>
              {loading ? "Posting…" : "Post"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
