"use client";

import { useState, useEffect, useRef, useCallback, createContext, useContext } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { MessageSquare, Heart, Clock, MoreHorizontal, ArrowBigUp, ArrowBigDown, PenSquare, Share2, Send, Users, Flag, UserPlus } from "lucide-react";
import { type DocumentData, collection, collectionGroup, query, orderBy, onSnapshot, doc, setDoc, serverTimestamp, limit, startAfter, QueryDocumentSnapshot, getDocs, where, getDoc, writeBatch, documentId, deleteDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { MultiImageUpload } from "@/components/image-upload";
import { MediaCarousel } from "@/components/media-carousel";
import { StorageImage } from "@/components/storage-image";
import { loadForYouPool } from "@/lib/for-you";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import Link from "next/link";
import { toast } from "sonner";
import { confirmAction } from "@/components/app-dialogs";
import type { AnyDoc } from "@/lib/types";
import { errorText } from "@/lib/errors";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface PostData { id: string; [key: string]: any }

// Lets a card (edit, close) update the post in the feed without refetching.
const PostUpdateContext = createContext<(id: string, changes: Partial<PostData>) => void>(() => {});

export default function CommunityPage() {
  const { user } = useAuth();
  // Latest first: with a small community, Trending keeps the same early posts on top.
  const [activeSort, setActiveSort] = useState("latest");
  const [activeTab, setActiveTab] = useState("all");
  const [posts, setPosts] = useState<PostData[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);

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
        if (activeTab !== "all") q = query(q, where("postType", "==", activeTab));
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

  return (
    <div className="relative mx-auto max-w-6xl space-y-6 *:max-w-2xl">
      <PageHeader
        title="Community"
        description="Moments, Looking for posts and SUgrams from students and projects."
        actions={
          /* For You is ranked by forYouScore, so the sort toggle is hidden there */
          <div className={`flex rounded-xl bg-muted p-1 ${activeTab === "foryou" ? "invisible" : ""}`}>
            <button
              onClick={() => setActiveSort("latest")}
              aria-pressed={activeSort === "latest"}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors ${activeSort === "latest" ? "bg-background text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              Latest
            </button>
            <button
              onClick={() => setActiveSort("trending")}
              aria-pressed={activeSort === "trending"}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors ${activeSort === "trending" ? "bg-background text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              Trending
            </button>
          </div>
        }
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="flex h-auto! w-full justify-start gap-2 overflow-x-auto bg-transparent p-0 no-scrollbar">
          <TabsTrigger value="foryou" className="h-9 flex-none snap-start rounded-full border border-border bg-background px-4 hover:bg-muted data-active:border-primary data-active:bg-primary data-active:text-primary-foreground data-active:shadow-none">
            For you
          </TabsTrigger>
          <TabsTrigger value="all" className="h-9 flex-none snap-start rounded-full border border-border bg-background px-4 hover:bg-muted data-active:border-primary data-active:bg-primary data-active:text-primary-foreground data-active:shadow-none">
            Everything
          </TabsTrigger>
          <TabsTrigger value="Moment" className="h-9 flex-none snap-start rounded-full border border-border bg-background px-4 hover:bg-muted data-active:border-primary data-active:bg-primary data-active:text-primary-foreground data-active:shadow-none">
            Moments
          </TabsTrigger>
          <TabsTrigger value="Collab" className="h-9 flex-none snap-start rounded-full border border-border bg-background px-4 hover:bg-muted data-active:border-primary data-active:bg-primary data-active:text-primary-foreground data-active:shadow-none">
            Looking for
          </TabsTrigger>
          <TabsTrigger value="SUgram" className="h-9 flex-none snap-start rounded-full border border-border bg-background px-4 hover:bg-muted data-active:border-primary data-active:bg-primary data-active:text-primary-foreground data-active:shadow-none">
            SUgram
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="space-y-6">
        <PostUpdateContext.Provider value={(id, changes) => setPosts(prev => prev.map(p => p.id === id ? { ...p, ...changes } : p))}>
          {posts.map((post) => (
            <FeedPost key={post.id} post={post} onVote={(d) => handleVote(post.id, d)} onFlag={() => handleFlag(post.id)} />
          ))}
        </PostUpdateContext.Provider>
        {loading && <div className="py-4 text-center text-sm text-muted-foreground">Loading posts…</div>}
        {!loading && posts.length === 0 && (
          <EmptyState title="No posts found" description="Be the first to share something!" />
        )}
        <div ref={observerTarget} className="h-10" />
      </div>

      <CreatePostModal />
      <DeepLinkedPost />
    </div>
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
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="p-4 pb-3"><PostHeader post={post} onFlag={onFlag} /></div>
      {post.media && post.media.length > 0 && <MediaCarousel media={post.media} />}
      <div className="p-4">
        <PostActions post={post} onVote={onVote} />
        <p className="text-sm font-bold mb-1">{post.upvotes || 0} likes</p>
        <p className="text-sm"><span className="font-bold mr-2">{post.authorName}</span><MentionText text={post.content} /></p>
      </div>
    </div>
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
    <div className="rounded-2xl border border-border bg-card p-5">
      <PostHeader post={post} onFlag={onFlag} />
      <div className="mt-4 mb-6">
        <h3 className="font-bold text-xl mb-2">{post.title}</h3>
        <p className="text-muted-foreground whitespace-pre-wrap"><MentionText text={post.content} /></p>
      </div>

      {post.tags && post.tags.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-6">
          {post.tags.map((tag: string) => (
            <Badge key={tag} variant="secondary" className="bg-secondary text-muted-foreground font-bold">{tag}</Badge>
          ))}
        </div>
      )}

      <div className="pt-4 border-t border-border flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className={`flex items-center gap-2 text-sm font-semibold ${status === "Open" && hoursLeft !== null && hoursLeft < 6 ? "text-destructive" : status === "Open" ? "text-foreground" : "text-muted-foreground"}`}>
          <Clock className="w-4 h-4" />
          {status === "Open"
            ? (hoursLeft !== null && hoursLeft < 48 ? `Closes in ${hoursLeft}h` : "Open")
            : `${status}${isAuthor && post.applicantCount ? ` · ${post.applicantCount} applicants to review` : ""}`}
        </div>

        {isAuthor ? (
          <div className="flex flex-wrap gap-2">
          {status === "Open" && (
            <Button variant="outline" onClick={handleClose}>Close post</Button>
          )}
          <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
            <DialogTrigger render={<Button onClick={loadApplicants}>
                <Users className="w-4 h-4 mr-2" /> Review applicants
              </Button>} />
            <DialogContent className="sm:max-w-md rounded-3xl border-border bg-white max-h-[80vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle className="text-xl font-bold">Applicants for {post.title}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-4">
                {applicants.length === 0 && <p className="text-muted-foreground">No applicants yet.</p>}
                {applicants.map(app => (
                  <div key={app.id} className="bg-secondary p-4 rounded-xl">
                    <div className="flex items-center gap-3 mb-2">
                      <div className="w-9 h-9 rounded-full bg-background overflow-hidden shrink-0 flex items-center justify-center font-bold text-muted-foreground">
                        {app.profile.avatarUrl
                          ? <StorageImage src={app.profile.avatarUrl} alt="" size={36} />
                          : (app.profile.fullName || "?").charAt(0)}
                      </div>
                      <div>
                        <p className="font-bold leading-tight">{app.profile.fullName || app.profile.username || "Student"}</p>
                        <Link href={`/profile/${app.id}`} className="text-xs font-bold text-primary hover:underline">View profile</Link>
                      </div>
                    </div>
                    <p className="text-sm font-medium mb-3">&ldquo;{app.pitch}&rdquo;</p>
                    <div className="flex items-center justify-between">
                      <Badge variant="secondary">{app.status || "Pending"}</Badge>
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
            <DialogTrigger render={<Button disabled={status !== "Open"} className="disabled:opacity-50">
                {status === "Open" ? "I'm Interested" : "Closed"}
              </Button>} />
            <DialogContent className="sm:max-w-md rounded-3xl border-border bg-white">
              <DialogHeader>
                <DialogTitle className="text-xl font-bold">Connect with {post.authorName}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <p className="text-sm text-muted-foreground font-medium">Let them know why you are a good fit for this!</p>
                <Textarea value={pitch} onChange={e=>setPitch(e.target.value)} maxLength={280} className="p-4 min-h-[120px] resize-none" placeholder="Short pitch…" />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={()=>setModalOpen(false)}>Cancel</Button>
                  <Button onClick={handleApply} disabled={applying || !pitch}>
                    Send Request
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </div>
    </div>
  );
}

function SUgramCard({ post, onVote, onFlag }: { post: PostData, onVote: (d: number) => void, onFlag: () => void }) {
  const myVote = post.myVote || 0;
  const netScore = (post.upvotes || 0) - (post.downvotes || 0);

  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <PostHeader post={post} onFlag={onFlag} />
      <p className="my-4 whitespace-pre-wrap">
        <MentionText text={post.content} />
      </p>

      <div className="flex items-center gap-4 border-t border-border pt-4">
        <div className="flex items-center gap-1 bg-secondary rounded-full p-1">
          <Button variant="ghost" size="icon" aria-label="Upvote" aria-pressed={myVote === 1} onClick={() => onVote(1)} className={`h-8 w-8 rounded-2xl hover:bg-white transition-colors btn-spring ${myVote === 1 ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}>
            <ArrowBigUp className={`w-5 h-5 ${myVote === 1 ? "fill-primary text-primary" : ""}`} />
          </Button>
          <span className="font-bold text-sm px-1">{netScore}</span>
          <Button variant="ghost" size="icon" aria-label="Downvote" aria-pressed={myVote === -1} onClick={() => onVote(-1)} className={`h-8 w-8 rounded-2xl hover:bg-white transition-colors btn-spring ${myVote === -1 ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}>
            <ArrowBigDown className={`w-5 h-5 ${myVote === -1 ? "fill-primary text-primary" : ""}`} />
          </Button>
        </div>

        <SinglePostModal post={post}>
          <Button variant="ghost" className="hover:bg-secondary text-muted-foreground hover:text-foreground">
            <MessageSquare className="w-4 h-4 mr-2" />
            Reply
          </Button>
        </SinglePostModal>
      </div>
    </div>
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

  return (
    <div className="flex items-center gap-3">
      <div className="relative size-10 shrink-0 overflow-hidden rounded-full bg-secondary">
         {post.authorAvatar ? <StorageImage src={post.authorAvatar} alt="" size={40} /> : <span className="flex size-full items-center justify-center bg-primary/10 text-sm font-semibold text-primary">{(post.authorName || "?").charAt(0).toUpperCase()}</span>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {post.authorType === "User" && post.authorName !== "Deleted user" ? (
            <Link href={`/profile/${post.authorId}`} className="font-bold text-sm leading-tight hover:underline">{post.authorName}</Link>
          ) : (
            <p className="font-bold text-sm leading-tight">{post.authorName}</p>
          )}
          {post.authorType === "Project" && (
            <Badge className="h-5 bg-primary/10 px-2 text-[11px] text-primary">Verified project</Badge>
          )}
          {post.authorType === "User" && post.authorLeaderOf && (
            <Badge variant="secondary" className="h-5 px-2 text-[11px] text-muted-foreground">Leads {post.authorLeaderOf}</Badge>
          )}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">{post.postType === "Collab" ? "Looking for" : post.postType}</p>
        {post.isQuarantined && (
          <p className="text-xs font-bold text-primary mt-1">Post pending safety review. Only you can see it for now.</p>
        )}
      </div>
      <div className="ml-auto relative">
        <Button variant="ghost" size="icon" aria-label="More actions" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)} className="text-muted-foreground hover:bg-secondary">
          <MoreHorizontal className="w-5 h-5" />
        </Button>
        {menuOpen && (
          <div className="absolute right-0 top-10 w-36 bg-white border border-border shadow-lg rounded-xl overflow-hidden z-20 animate-in fade-in zoom-in-95">
            {isAuthor ? (
              <button
                onClick={(e) => { e.stopPropagation(); setEditOpen(true); setMenuOpen(false); }}
                className="w-full text-left px-4 py-3 text-sm font-bold hover:bg-secondary transition-colors flex items-center gap-2"
              >
                <PenSquare className="w-4 h-4" /> Edit post
              </button>
            ) : (
              <>
                <button
                  onClick={(e) => { e.stopPropagation(); handleFollow(); setMenuOpen(false); }}
                  className="w-full text-left px-4 py-3 text-sm font-bold hover:bg-secondary transition-colors flex items-center gap-2"
                >
                  <UserPlus className="w-4 h-4" /> Follow / unfollow {post.authorName}
                </button>
                <button
                  onClick={(e) => { e.stopPropagation(); onFlag(); setMenuOpen(false); }}
                  className="w-full text-left px-4 py-3 text-sm font-bold text-destructive hover:bg-destructive/10 transition-colors flex items-center gap-2 border-t border-border"
                >
                  <Flag className="w-4 h-4" /> Report Post
                </button>
              </>
            )}
          </div>
        )}
      </div>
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
      <DialogContent className="sm:max-w-lg rounded-3xl border-border bg-white">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold">Edit post</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {post.postType === "Collab" && (
            <Input value={title} onChange={e => setTitle(e.target.value)} maxLength={150} placeholder="Title" />
          )}
          <Textarea value={content} onChange={e => setContent(e.target.value)} maxLength={10000} className="p-4 min-h-[140px]" />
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

  return (
    <div className="flex gap-2 mb-3">
      <Button variant="ghost" size="icon" aria-label={hasLiked ? "Unlike" : "Like"} aria-pressed={hasLiked} onClick={() => onVote(1)} className={`rounded-2xl hover:bg-secondary transition-colors btn-spring ${hasLiked ? "text-primary hover:text-primary" : "text-muted-foreground hover:text-foreground"}`}>
        <Heart className={`w-6 h-6 ${hasLiked ? "fill-primary text-primary" : ""}`} />
      </Button>
      <SinglePostModal post={post}>
        <Button variant="ghost" size="icon" aria-label="Comments" className="hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors">
          <MessageSquare className="w-6 h-6" />
        </Button>
      </SinglePostModal>
      <Button variant="ghost" size="icon" aria-label="Copy link to post" className="ml-auto hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors" onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(window.location.origin + "/community?post=" + post.id); toast.success("Post link copied!"); }}><Share2 className="w-6 h-6" /></Button>
    </div>
  );
}

// Thread Modal
function SinglePostModal({ post, children, defaultOpen = false }: { post: PostData, children?: React.ReactNode, defaultOpen?: boolean }) {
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
      <DialogContent className="sm:max-w-xl rounded-2xl border-border bg-white p-0 overflow-hidden flex flex-col max-h-[85vh]">
        <DialogHeader className="p-4 border-b border-border flex flex-row items-center justify-between sticky top-0 bg-white/80 backdrop-blur-md z-10">
          <DialogTitle className="text-lg font-bold">Thread</DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="bg-secondary/30 p-4 rounded-2xl">
            <PostHeader post={post} onFlag={() => {}} />
            <p className="mt-4 px-4 font-medium whitespace-pre-wrap"><MentionText text={post.content} /></p>
          </div>

          <div className="space-y-4">
            {comments.length === 0 && pending.length === 0 && <p className="text-center text-muted-foreground font-medium">No comments yet. Start the conversation.</p>}
            {[...comments, ...pending].map(c => (
              <div key={c.id} id={`comment-${c.id}`} className={`flex gap-3 transition-opacity ${c.parentId ? "ml-8" : ""} ${c._pending ? "opacity-60" : ""}`}>
                <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-xs font-semibold text-primary">
                  {c.authorAvatar ? <StorageImage src={c.authorAvatar} alt="" size={32} /> : (c.authorName || "?").charAt(0).toUpperCase()}
                </div>
                <div className="flex-1">
                  <div className="bg-secondary/50 p-3 rounded-2xl rounded-tl-none inline-block max-w-full">
                    <p className="font-bold text-sm mb-1">{c.authorName}</p>
                    {c.parentName && (
                      <span className="text-xs font-bold text-primary mr-1">@{c.parentName}</span>
                    )}
                    <span className="text-sm wrap-break-word"><MentionText text={c.content} /></span>
                    {c.isQuarantined && (
                      <span className="block text-xs font-bold text-primary mt-1">Pending safety review. Only you can see this.</span>
                    )}
                  </div>
                  {c._pending ? (
                    <p className="mt-1 ml-2 text-xs font-medium text-muted-foreground">Sending…</p>
                  ) : (
                  <div className="flex items-center gap-4 mt-1 ml-2 text-xs font-bold text-muted-foreground">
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

        <div className="p-4 border-t border-border bg-white flex flex-col gap-2">
          {replyTo && (
            <div className="flex items-center justify-between bg-secondary/50 text-xs font-bold px-3 py-1.5 rounded-full w-max">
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

// Create Post Modal
function CreatePostModal() {
  const { user } = useAuth();
  const [postType, setPostType] = useState("Moment");
  const [authorType, setAuthorType] = useState("User");

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [mediaUrls, setMediaUrls] = useState<string[]>([]);
  const [tagsStr, setTagsStr] = useState("");
  const [expiry, setExpiry] = useState("24h");
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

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

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="icon-lg" aria-label="Create post" className="fixed right-5 bottom-24 z-30 size-14 rounded-2xl shadow-lg md:right-8 md:bottom-8">
          <PenSquare className="w-6 h-6" />
        </Button>} />
      <DialogContent className="sm:max-w-md rounded-3xl border-border bg-white overflow-hidden">
        <DialogHeader className="p-6 pb-0">
          <DialogTitle className="text-2xl font-bold">Create a new post</DialogTitle>
        </DialogHeader>
        <div className="p-6 space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Post as</label>
              <Select value={authorType} onValueChange={v => v && setAuthorType(v)} items={{ User: "Personal Account", ...Object.fromEntries(ledProjects.map(p => [p.id, p.name])) }}>
                <SelectTrigger className="font-bold bg-secondary border-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="User">Personal account</SelectItem>
                  {ledProjects.map(p => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">Type</label>
              <Select value={postType} onValueChange={v => v && setPostType(v)}>
                <SelectTrigger className="font-bold bg-secondary border-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Moment">Moment</SelectItem>
                  <SelectItem value="Collab">Looking for</SelectItem>
                  <SelectItem value="SUgram">SUgram</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-4">
            {postType === "Moment" && (
              <>
                <MultiImageUpload value={mediaUrls} onChange={setMediaUrls} max={4} />
                <Textarea value={content} onChange={e=>setContent(e.target.value)} placeholder="Write a caption…" className="p-4 resize-none border-border" />
              </>
            )}

            {postType === "Collab" && (
              <>
                <Input value={title} onChange={e=>setTitle(e.target.value)} placeholder="What are you looking for? e.g. A designer for our app" />
                <Input value={tagsStr} onChange={e=>setTagsStr(e.target.value)} placeholder="Skills you need, comma separated" />
                <div className="flex items-center gap-4">
                  <label className="text-sm font-bold w-24">Expires in:</label>
                  <Select value={expiry} onValueChange={v => v && setExpiry(v)} items={{ "24h": "24 Hours", "48h": "48 Hours", "1w": "1 Week" }}>
                    <SelectTrigger className="font-bold border border-border">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="24h">24 Hours</SelectItem>
                      <SelectItem value="48h">48 Hours</SelectItem>
                      <SelectItem value="1w">1 Week</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Textarea value={content} onChange={e=>setContent(e.target.value)} placeholder="Project details…" className="p-4 min-h-[100px] resize-none" />
              </>
            )}

            {postType === "SUgram" && (
              <Textarea value={content} onChange={e=>setContent(e.target.value)} placeholder="Start a discussion…" className="p-4 min-h-[150px] resize-none text-lg" />
            )}
          </div>

          <div className="flex gap-2 justify-end pt-2">
            <Button variant="ghost" onClick={()=>setOpen(false)}>Cancel</Button>
            <Button disabled={loading} onClick={handlePost}>
              {loading ? "Publishing…" : "Publish post"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
