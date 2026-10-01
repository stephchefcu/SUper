"use client";

import { useState, useEffect, useRef, useCallback, createContext, useContext } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { MessageSquare, Heart, Clock, MoreHorizontal, ArrowBigUp, ArrowBigDown, Image as ImageIcon, PenSquare, Share2, Send, Loader2, Users, CheckCircle2, Flag, UserPlus } from "lucide-react";
import { collection, collectionGroup, query, orderBy, onSnapshot, doc, setDoc, serverTimestamp, limit, startAfter, QueryDocumentSnapshot, getDocs, where, getDoc, writeBatch, documentId } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { ImageUpload } from "@/components/image-upload";
import { loadForYouPool } from "@/lib/for-you";
import { EmptyState } from "@/components/empty-state";
import Link from "next/link";
import Image from "next/image";
import { toast } from "sonner";
import { confirmAction } from "@/components/app-dialogs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface PostData { id: string; [key: string]: any }

// Lets a card (edit, close) update the post in the feed without refetching.
const PostUpdateContext = createContext<(id: string, changes: Partial<PostData>) => void>(() => {});

export default function CommunityPage() {
  const { user } = useAuth();
  const [activeSort, setActiveSort] = useState("trending");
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

      // Resolve user votes (No N+1 array reads; scalable concurrent fetch)
      let userVotes: Record<string, number> = {};
      if (user && newPosts.length > 0) {
        const votePromises = newPosts.map(async (p) => {
           const vSnap = await getDoc(doc(db, `posts/${p.id}/votes`, user.uid));
           return { id: p.id, vote: vSnap.exists() ? vSnap.data().value : 0 };
        });
        const voteResults = await Promise.all(votePromises);
        userVotes = voteResults.reduce((acc, curr) => ({ ...acc, [curr.id]: curr.vote }), {});
      }

      const newPostsWithVotes = newPosts.map(p => ({
        ...p,
        myVote: userVotes[p.id] || 0
      }));

      setHasMore(pageFull);

      if (isNextPage) {
        // Scores shift between page loads, so the same post can come back: de-duplicate by id.
        setPosts(prev => [...prev, ...newPostsWithVotes.filter(p => !prev.some(x => x.id === p.id))]);
      } else {
        setPosts(newPostsWithVotes);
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

  const handleVote = async (postId: string, delta: number) => {
    if (!user) return toast.error("Log in first");
    const post = posts.find(p => p.id === postId);
    if (!post) return;

    const currentVote = post.myVote || 0;
    const batch = writeBatch(db);
    const postRef = doc(db, "posts", postId);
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
    await batch.commit();
  };

  const handleFlag = async (postId: string) => {
    if (!user) return toast.error("Log in first");
    try {
      // One report per student per post (rate limited); flagCount is maintained server-side
      await httpsCallable(functions, "reportContent")({ targetType: "Post", postId, reason: "Inappropriate content" });
      toast.success("Post reported for moderation review.");
    } catch (e) {
      toast.error((e as Error).message || "Failed to report post.");
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-24 relative">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-6 rounded-[2rem] border border-border sticky top-4 z-20">
        <h1 className="text-3xl font-black tracking-tight">Community</h1>
        
        {/* For You is ranked by forYouScore, so the sort toggle is hidden there */}
        <div className={`flex bg-secondary p-1 rounded-full ${activeTab === "foryou" ? "invisible" : ""}`}>
          <button
            onClick={() => setActiveSort("trending")}
            className={`px-4 py-1.5 rounded-full font-bold text-sm transition-colors ${activeSort === "trending" ? "bg-white text-foreground" : "text-muted-foreground hover:text-foreground"}`}
          >
            Trending
          </button>
          <button 
            onClick={() => setActiveSort("latest")}
            className={`px-4 py-1.5 rounded-full font-bold text-sm transition-colors ${activeSort === "latest" ? "bg-white text-foreground" : "text-muted-foreground hover:text-foreground"}`}
          >
            Latest
          </button>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="bg-transparent space-x-2 p-0 mb-6 flex overflow-x-auto no-scrollbar">
          <TabsTrigger value="foryou" className="rounded-2xl px-6 py-2.5 font-bold border border-border bg-white data-[state=active]:bg-foreground data-[state=active]:text-background transition-colors">
            For You
          </TabsTrigger>
          <TabsTrigger value="all" className="rounded-2xl px-6 py-2.5 font-bold border border-border bg-white data-[state=active]:bg-foreground data-[state=active]:text-background transition-colors">
            Everything
          </TabsTrigger>
          <TabsTrigger value="Moment" className="rounded-2xl px-6 py-2.5 font-bold border border-border bg-white data-[state=active]:bg-foreground data-[state=active]:text-background transition-colors">
            Moments
          </TabsTrigger>
          <TabsTrigger value="Collab" className="rounded-2xl px-6 py-2.5 font-bold border border-border bg-white data-[state=active]:bg-foreground data-[state=active]:text-background transition-colors">
            Collabs
          </TabsTrigger>
          <TabsTrigger value="SUgram" className="rounded-2xl px-6 py-2.5 font-bold border border-border bg-white data-[state=active]:bg-foreground data-[state=active]:text-background transition-colors">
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
        {loading && <div className="text-center py-4 font-bold text-muted-foreground">Loading posts...</div>}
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
    <div className="bg-white border border-border rounded-[2rem] overflow-hidden">
      <PostHeader post={post} onFlag={onFlag} />
      {post.media && post.media.length > 0 && (
        <div className="relative w-full aspect-[4/5] bg-secondary">
          <Image src={post.media[0].url} alt="Moment" fill className="object-cover" />
        </div>
      )}
      <div className="p-4">
        <PostActions post={post} onVote={onVote} />
        <p className="text-sm font-bold mb-1">{post.upvotes || 0} likes</p>
        <p className="text-sm"><span className="font-bold mr-2">{post.authorName}</span><MentionText text={post.content} /></p>
      </div>
    </div>
  );
}

function CollabCard({ post, onVote, onFlag }: { post: PostData, onVote: (d: number) => void, onFlag: () => void }) {
  const { user } = useAuth();
  const [pitch, setPitch] = useState("");
  const [applying, setApplying] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  // Review state
  const [applicants, setApplicants] = useState<any[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);

  const updatePost = useContext(PostUpdateContext);
  const isAuthor = user?.uid === post.authorId;
  const isExpired = post.expiresAt && new Date(post.expiresAt.toDate()) < new Date();
  // The expiry job runs every 15 minutes, so the timestamp also closes it right away.
  const status: "Open" | "Closed" | "Expired" = post.collabStatus === "Closed" ? "Closed"
    : post.collabStatus === "Expired" || isExpired ? "Expired" : "Open";
  const hoursLeft = post.expiresAt ? Math.max(0, Math.round((post.expiresAt.toDate().getTime() - Date.now()) / 3600e3)) : null;

  const handleClose = async () => {
    if (!await confirmAction({ title: "Close this Collab?", description: "No new applications will come in. You can still review the ones you have.", confirmLabel: "Close Collab", destructive: true })) return;
    try {
      await httpsCallable(functions, "closeCollab")({ postId: post.id });
      updatePost(post.id, { collabStatus: "Closed" });
      toast.success("Collab closed.");
    } catch (e) {
      toast.error((e as Error).message || "Could not close the Collab.");
    }
  };

  const handleApply = async () => {
    if (!user) return toast.error("Log in first");
    
    // Hint only; applyToCollab enforces the 60% gate with the server-computed profileCompletion
    if ((user?.userData?.profileCompletion || 0) < 60) {
      return toast.error("Complete your profile to at least 60% to apply for Collabs!");
    }

    setApplying(true);
    try {
      await httpsCallable(functions, "applyToCollab")({ postId: post.id, pitch });
      toast.success("Application sent!");
      setModalOpen(false);
      setPitch("");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setApplying(false);
    }
  };

  const loadApplicants = async () => {
    setReviewOpen(true);
    const snap = await getDocs(query(collection(db, `posts/${post.id}/applicants`)));
    // Name and avatar come from the public profiles (30 per in-query)
    const ids = snap.docs.map(d => d.id);
    const profiles = new Map<string, any>();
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
    } catch (e: any) {
      toast.error(e.message || "Failed to update applicant.");
    }
  };

  return (
    <div className="bg-white border border-border rounded-[2rem] p-5">
      <PostHeader post={post} onFlag={onFlag} />
      <div className="mt-4 mb-6">
        <h3 className="font-black text-xl mb-2">{post.title}</h3>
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
        <div className={`flex items-center gap-2 text-sm font-bold ${status === "Open" ? "text-destructive" : "text-muted-foreground"}`}>
          <Clock className="w-4 h-4" />
          {status === "Open"
            ? (hoursLeft !== null && hoursLeft < 48 ? `Closes in ${hoursLeft}h` : "Open")
            : `${status}${isAuthor && post.applicantCount ? ` - ${post.applicantCount} applicants to review` : ""}`}
        </div>
        
        {isAuthor ? (
          <div className="flex flex-wrap gap-2">
          {status === "Open" && (
            <Button variant="outline" onClick={handleClose} className="rounded-2xl px-6 font-bold btn-spring">Close Collab</Button>
          )}
          <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
            <DialogTrigger render={<Button onClick={loadApplicants} className="rounded-2xl px-6 font-bold bg-foreground text-background hover:bg-foreground/90 btn-spring">
                <Users className="w-4 h-4 mr-2" /> Review Applicants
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
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={app.profile.avatarUrl} alt="" className="w-full h-full object-cover" />
                          : (app.profile.fullName || "?").charAt(0)}
                      </div>
                      <div>
                        <p className="font-bold leading-tight">{app.profile.fullName || app.profile.username || "Student"}</p>
                        <Link href={`/profile/${app.id}`} className="text-xs font-bold text-primary hover:underline">View Profile</Link>
                      </div>
                    </div>
                    <p className="text-sm font-medium mb-3">"{app.pitch}"</p>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold px-2 py-1 bg-background rounded-full uppercase tracking-wider">{app.status || 'Pending'}</span>
                      {(!app.status || app.status === 'Pending') && (
                        <div className="space-x-2">
                          <Button size="sm" variant="outline" onClick={() => handleDecide(app.id, 'Declined')} className="font-bold rounded-2xl text-destructive">Decline</Button>
                          <Button size="sm" onClick={() => handleDecide(app.id, 'Accepted')} className="font-bold rounded-2xl bg-primary text-primary-foreground">Accept</Button>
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
            <DialogTrigger render={<Button disabled={status !== "Open"} className="rounded-2xl px-8 font-bold bg-primary text-primary-foreground hover:bg-primary/90 btn-spring disabled:opacity-50">
                {status === "Open" ? "I'm Interested" : "Closed"}
              </Button>} />
            <DialogContent className="sm:max-w-md rounded-3xl border-border bg-white">
              <DialogHeader>
                <DialogTitle className="text-xl font-bold">Connect with {post.authorName}</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <p className="text-sm text-muted-foreground font-medium">Let them know why you are a good fit for this!</p>
                <Textarea value={pitch} onChange={e=>setPitch(e.target.value)} maxLength={280} className="rounded-2xl p-4 min-h-[120px] resize-none" placeholder="Short pitch..." />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={()=>setModalOpen(false)} className="rounded-2xl font-bold">Cancel</Button>
                  <Button onClick={handleApply} disabled={applying || !pitch} className="rounded-2xl font-bold bg-primary text-primary-foreground hover:bg-primary/90 btn-spring">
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
    <div className="bg-white border border-border rounded-[2rem] p-5">
      <PostHeader post={post} onFlag={onFlag} />
      <p className="text-lg font-medium whitespace-pre-wrap my-4">
        <MentionText text={post.content} />
      </p>
      
      <div className="flex items-center gap-4 border-t border-border pt-4">
        <div className="flex items-center gap-1 bg-secondary rounded-full p-1">
          <Button variant="ghost" size="icon" onClick={() => onVote(1)} className={`h-8 w-8 rounded-2xl hover:bg-white transition-colors btn-spring ${myVote === 1 ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}>
            <ArrowBigUp className={`w-5 h-5 ${myVote === 1 ? "fill-primary text-primary" : ""}`} />
          </Button>
          <span className="font-bold text-sm px-1">{netScore}</span>
          <Button variant="ghost" size="icon" onClick={() => onVote(-1)} className={`h-8 w-8 rounded-2xl hover:bg-white transition-colors btn-spring ${myVote === -1 ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}>
            <ArrowBigDown className={`w-5 h-5 ${myVote === -1 ? "fill-primary text-primary" : ""}`} />
          </Button>
        </div>
        
        <SinglePostModal post={post}>
          <Button variant="ghost" className="rounded-2xl hover:bg-secondary text-muted-foreground hover:text-foreground font-bold btn-spring">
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
    if (!user) return toast.error("Log in first");
    try {
      const res = await httpsCallable<object, { following: boolean }>(functions, "toggleFollow")(
        post.authorType === "Project" && post.linkedProjectId
          ? { targetId: post.linkedProjectId, targetType: "project" }
          : { targetId: post.authorId, targetType: "user" });
      toast.success(res.data.following ? `Following ${post.authorName}` : `Unfollowed ${post.authorName}`);
    } catch(e) {
      toast.error("Failed to follow");
    }
  };

  return (
    <div className="flex items-center gap-3 p-4 pb-0">
      <div className="w-10 h-10 rounded-full bg-secondary border border-border overflow-hidden shrink-0 relative">
         {post.authorAvatar && <Image src={post.authorAvatar} alt="avatar" fill className="object-cover" />}
      </div>
      <div>
        <div className="flex items-center gap-2">
          {post.authorType === "User" && post.authorName !== "Deleted user" ? (
            <Link href={`/profile/${post.authorId}`} className="font-bold text-sm leading-tight hover:underline">{post.authorName}</Link>
          ) : (
            <p className="font-bold text-sm leading-tight">{post.authorName}</p>
          )}
          {post.authorType === "Project" && (
            <Badge className="h-5 px-1.5 text-[10px] bg-primary/10 text-primary border-0 rounded">Verified Project</Badge>
          )}
          {post.authorType === "User" && post.authorLeaderOf && (
            <Badge className="h-5 px-1.5 text-[10px] bg-secondary text-muted-foreground border-0 rounded">Leader: {post.authorLeaderOf}</Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground font-bold uppercase tracking-wider mt-0.5">{post.postType}</p>
        {post.isQuarantined && (
          <p className="text-xs font-bold text-primary mt-1">Post pending safety review. Only you can see it for now.</p>
        )}
      </div>
      <div className="ml-auto relative">
        <Button variant="ghost" size="icon" onClick={() => setMenuOpen(!menuOpen)} className="rounded-2xl text-muted-foreground hover:bg-secondary btn-spring" title="More">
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
      toast.error((e as Error).message || "Could not save your changes.");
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
            <Input value={title} onChange={e => setTitle(e.target.value)} maxLength={150} placeholder="Title" className="rounded-2xl h-12 px-4" />
          )}
          <Textarea value={content} onChange={e => setContent(e.target.value)} maxLength={10000} className="rounded-2xl p-4 min-h-[140px]" />
          <Input value={tagsStr} onChange={e => setTagsStr(e.target.value)} placeholder="Tags, comma separated (max 5)" className="rounded-2xl h-12 px-4" />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)} className="rounded-2xl font-bold">Cancel</Button>
            <Button onClick={save} disabled={saving || !content.trim() || (post.postType === "Collab" && !title.trim())} className="rounded-2xl font-bold">
              {saving ? "Saving..." : "Save"}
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
      <Button variant="ghost" size="icon" onClick={() => onVote(1)} className={`rounded-2xl hover:bg-secondary transition-colors btn-spring ${hasLiked ? "text-primary hover:text-primary" : "text-muted-foreground hover:text-foreground"}`}>
        <Heart className={`w-6 h-6 ${hasLiked ? "fill-primary text-primary" : ""}`} />
      </Button>
      <SinglePostModal post={post}>
        <Button variant="ghost" size="icon" className="rounded-2xl hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors btn-spring">
          <MessageSquare className="w-6 h-6" />
        </Button>
      </SinglePostModal>
      <Button variant="ghost" size="icon" className="ml-auto rounded-2xl hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors btn-spring" onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(window.location.origin + "/community?post=" + post.id); toast.success("Post link copied!"); }}><Share2 className="w-6 h-6" /></Button>
    </div>
  );
}

// Thread Modal
function SinglePostModal({ post, children, defaultOpen = false }: { post: PostData, children?: React.ReactNode, defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const [comments, setComments] = useState<any[]>([]);
  const [commentText, setCommentText] = useState("");
  const [replyTo, setReplyTo] = useState<{id: string, name: string} | null>(null);
  const { user } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const commentsRef = collection(db, `posts/${post.id}/comments`);
    // Everyone sees visible comments; authors also see their own held (quarantined) comments,
    // which the rules only allow through a query scoped to the author.
    let visible: any[] = [];
    let ownHeld: any[] = [];
    const publish = () => setComments(
      [...visible, ...ownHeld].sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0)));

    const unsubVisible = onSnapshot(
      query(commentsRef, where("isDeleted", "==", false), where("isQuarantined", "==", false), orderBy("createdAt", "asc")),
      snap => { visible = snap.docs.map(d => ({ id: d.id, ...d.data() })); publish(); });
    const unsubOwn = user ? onSnapshot(
      query(commentsRef, where("authorId", "==", user.uid), where("isQuarantined", "==", true)),
      snap => { ownHeld = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter((c: any) => !c.isDeleted); publish(); })
      : () => {};
    return () => { unsubVisible(); unsubOwn(); };
  }, [open, post.id, user]);

  const handleSend = async () => {
    if (!user || !commentText.trim()) return;
    try {
      await httpsCallable(functions, "createComment")({
        postId: post.id,
        content: commentText,
        parentId: replyTo ? replyTo.id : null,
        parentName: replyTo ? replyTo.name : null,
      });
      setCommentText("");
      setReplyTo(null);
    } catch (e: any) {
      toast.error(e?.message || "Error posting comment.");
    }
  };

  const handleCommentVote = async (commentId: string, val: number) => {
    if (!user) return toast.error("Must be logged in.");
    try {
      const voteRef = doc(db, `posts/${post.id}/comments/${commentId}/votes`, user.uid);
      const voteDoc = await getDoc(voteRef);
      const currentVote = voteDoc.exists() ? voteDoc.data().value : 0;
      if (currentVote === val) return;

      // onCommentVote applies the delta to upvotes/downvotes server-side
      await setDoc(voteRef, { userId: user.uid, value: val, createdAt: serverTimestamp() });
    } catch(e) {
      toast.error("Failed to vote.");
    }
  };

  const handleCommentFlag = async (commentId: string) => {
    if (!user) return toast.error("Must be logged in.");
    try {
      await httpsCallable(functions, "reportContent")({ targetType: "Comment", postId: post.id, commentId, reason: "Inappropriate content" });
      toast.success("Comment reported for moderation.");
    } catch (e) {
      toast.error((e as Error).message || "Failed to report comment.");
    }
  };

  const handleReplyClick = (c: any) => {
    setReplyTo({ id: c.id, name: c.authorName });
    if (inputRef.current) inputRef.current.focus();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {children && <DialogTrigger render={children as React.ReactElement} />}
      <DialogContent className="sm:max-w-xl rounded-[2rem] border-border bg-white p-0 overflow-hidden flex flex-col max-h-[85vh]">
        <DialogHeader className="p-4 border-b border-border flex flex-row items-center justify-between sticky top-0 bg-white/80 backdrop-blur-md z-10">
          <DialogTitle className="text-lg font-bold">Thread</DialogTitle>
        </DialogHeader>
        
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="bg-secondary/30 p-4 rounded-2xl">
            <PostHeader post={post} onFlag={() => {}} />
            <p className="mt-4 px-4 font-medium whitespace-pre-wrap"><MentionText text={post.content} /></p>
          </div>

          <div className="space-y-4">
            {comments.length === 0 && <p className="text-center text-muted-foreground font-medium">No comments yet.</p>}
            {comments.map(c => (
              <div key={c.id} className={`flex gap-3 ${c.parentId ? "ml-8" : ""}`}>
                <div className="w-8 h-8 rounded-full bg-secondary shrink-0 overflow-hidden">
                  {/* avatar logic can go here */}
                </div>
                <div className="flex-1">
                  <div className="bg-secondary/50 p-3 rounded-2xl rounded-tl-none inline-block max-w-full">
                    <p className="font-bold text-sm mb-1">{c.authorName}</p>
                    {c.parentName && (
                      <span className="text-xs font-bold text-primary mr-1">@{c.parentName}</span>
                    )}
                    <span className="text-sm break-words"><MentionText text={c.content} /></span>
                    {c.isQuarantined && (
                      <span className="block text-xs font-bold text-primary mt-1">Pending safety review. Only you can see this.</span>
                    )}
                  </div>
                  <div className="flex items-center gap-4 mt-1 ml-2 text-xs font-bold text-muted-foreground">
                    <button className="hover:text-foreground transition-colors" onClick={() => handleReplyClick(c)}>Reply</button>
                    <div className="flex items-center gap-1">
                      <button onClick={() => handleCommentVote(c.id, 1)} className="hover:text-primary transition-colors"><ArrowBigUp className="w-4 h-4" /></button>
                      <span>{c.upvotes || 0}</span>
                      <button onClick={() => handleCommentVote(c.id, -1)} className="hover:text-primary transition-colors"><ArrowBigDown className="w-4 h-4" /></button>
                    </div>
                    <button onClick={() => handleCommentFlag(c.id)} className="hover:text-destructive transition-colors ml-auto flex items-center gap-1"><Flag className="w-3 h-3" /> Flag</button>
                  </div>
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
            <Input ref={inputRef} value={commentText} onChange={e=>setCommentText(e.target.value)} placeholder="Write a comment..." className="flex-1 rounded-2xl h-12 px-6" onKeyDown={(e) => { if(e.key === 'Enter') handleSend(); }} />
            <Button onClick={handleSend} size="icon" className="w-12 h-12 rounded-2xl btn-spring bg-primary text-primary-foreground hover:bg-primary/90 shrink-0">
              <Send className="w-5 h-5" />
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
  const [mediaUrl, setMediaUrl] = useState(""); // Temporary state, will push to array on submit
  const [tagsStr, setTagsStr] = useState("");
  const [expiry, setExpiry] = useState("24h");
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  
  const [ledProjects, setLedProjects] = useState<any[]>([]);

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
        media: postType === "Moment" && mediaUrl ? [{ url: mediaUrl, aspectRatio: "1:1" }] : [],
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
      setMediaUrl("");
    } catch(e: any) {
      toast.error("Failed to post: " + e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="icon" className="fixed bottom-24 right-6 md:bottom-8 md:right-8 w-14 h-14 rounded-2xl bg-primary text-primary-foreground hover:bg-primary/90 btn-spring z-30 shadow-xl">
          <PenSquare className="w-6 h-6" />
        </Button>} />
      <DialogContent className="sm:max-w-md rounded-3xl border-border bg-white overflow-hidden">
        <DialogHeader className="p-6 pb-0">
          <DialogTitle className="text-2xl font-black">Create a New Post</DialogTitle>
        </DialogHeader>
        <div className="p-6 space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Post As</label>
              <Select value={authorType} onValueChange={v => v && setAuthorType(v)} items={{ User: "Personal Account", ...Object.fromEntries(ledProjects.map(p => [p.id, p.name])) }}>
                <SelectTrigger className="rounded-2xl h-12 px-4 font-bold bg-secondary border-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="User">Personal Account</SelectItem>
                  {ledProjects.map(p => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Post Type</label>
              <Select value={postType} onValueChange={v => v && setPostType(v)}>
                <SelectTrigger className="rounded-2xl h-12 px-4 font-bold bg-secondary border-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Moment">Moment</SelectItem>
                  <SelectItem value="Collab">Collab</SelectItem>
                  <SelectItem value="SUgram">SUgram</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-4">
            {postType === "Moment" && (
              <>
                <ImageUpload value={mediaUrl} onChange={setMediaUrl} maxSizeMB={5} aspectRatio="1:1" />
                <Textarea value={content} onChange={e=>setContent(e.target.value)} placeholder="Write a caption..." className="rounded-2xl p-4 resize-none bg-background border-border" />
              </>
            )}

            {postType === "Collab" && (
              <>
                <Input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Collab Title (e.g. Need a Designer)" className="rounded-2xl h-12 px-6" />
                <Input value={tagsStr} onChange={e=>setTagsStr(e.target.value)} placeholder="Required Skills (comma separated)" className="rounded-2xl h-12 px-6" />
                <div className="flex items-center gap-4">
                  <label className="text-sm font-bold w-24">Expires in:</label>
                  <Select value={expiry} onValueChange={v => v && setExpiry(v)} items={{ "24h": "24 Hours", "48h": "48 Hours", "1w": "1 Week" }}>
                    <SelectTrigger className="rounded-2xl h-10 px-4 font-bold border border-border">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="24h">24 Hours</SelectItem>
                      <SelectItem value="48h">48 Hours</SelectItem>
                      <SelectItem value="1w">1 Week</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Textarea value={content} onChange={e=>setContent(e.target.value)} placeholder="Project details..." className="rounded-2xl p-4 min-h-[100px] resize-none" />
              </>
            )}

            {postType === "SUgram" && (
              <Textarea value={content} onChange={e=>setContent(e.target.value)} placeholder="Start a discussion..." className="rounded-2xl p-4 min-h-[150px] resize-none text-lg" />
            )}
          </div>
          
          <div className="flex gap-2 justify-end pt-2">
            <Button variant="ghost" onClick={()=>setOpen(false)} className="rounded-2xl font-bold">Cancel</Button>
            <Button disabled={loading} onClick={handlePost} className="rounded-2xl px-8 h-12 font-bold bg-primary text-primary-foreground hover:bg-primary/90 btn-spring">
              {loading ? "Publishing..." : "Publish Post"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
