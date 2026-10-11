"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, startAfter, where, type QueryConstraint, type QueryDocumentSnapshot } from "firebase/firestore";
import { ArrowBigUp, MessageSquare } from "lucide-react";
import { toast } from "sonner";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { EmptyState } from "@/components/empty-state";
import { FilterChips } from "@/components/category-filter";
import { timeAgo } from "@/lib/time";
import { THREAD_SORTS, topicColor, type ThreadSort, type Topic } from "@/lib/topics";
import type { PostData } from "@/components/community/feed";

const PAGE = 20;

// Upvote a thread or take the upvote back. The count changes at once; onPostVote keeps the real one.
export async function toggleThreadUpvote(uid: string, post: PostData, update: (changes: Partial<PostData>) => void) {
  const was = post.myVote === 1;
  update({ myVote: was ? 0 : 1, upvotes: (post.upvotes || 0) + (was ? -1 : 1) });
  const ref = doc(db, `posts/${post.id}/votes`, uid);
  try {
    if (was) await deleteDoc(ref);
    else await setDoc(ref, { userId: uid, value: 1, createdAt: serverTimestamp() });
  } catch {
    update({ myVote: post.myVote, upvotes: post.upvotes });
    toast.error("Couldn't save your vote. Try again.");
  }
}

// The upvote button and count, Reddit-style, for threads and replies.
export function UpvoteButton({ count, voted, onClick, size = "md" }: { count: number; voted: boolean; onClick: () => void; size?: "sm" | "md" }) {
  return (
    <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onClick(); }}
      aria-label={voted ? "Remove upvote" : "Upvote"} aria-pressed={voted}
      className={`btn-spring inline-flex items-center gap-1 rounded-full font-semibold tabular-nums transition-colors ${size === "md" ? "h-9 px-2.5 text-sm" : "h-7 px-1.5 text-xs"} ${voted ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"}`}>
      <ArrowBigUp className={size === "md" ? "size-5" : "size-4"} fill={voted ? "currentColor" : "none"} />
      {count}
    </button>
  );
}

/** Threads in one topic, or in every topic (`topic` undefined). */
export function ThreadList({ topicId, topics, onNewThread }: { topicId?: string; topics?: Topic[] | null; onNewThread?: () => void }) {
  const { user } = useAuth();
  const [sort, setSort] = useState<ThreadSort>("hot");
  const [threads, setThreads] = useState<PostData[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  // Hot only ranks the last week's threads (trendingScore); after them the list carries on with New.
  const cursor = useRef<{ phase: "hot" | "new" | "top"; last: QueryDocumentSnapshot | null }>({ phase: "hot", last: null });
  const loadingRef = useRef(false);
  const observerTarget = useRef<HTMLDivElement>(null);

  const fetchPage = useCallback(async (reset: boolean) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    if (reset) cursor.current = { phase: sort === "hot" ? "hot" : sort, last: null };
    try {
      const base: QueryConstraint[] = [where("isDeleted", "==", false), where("isQuarantined", "==", false), where("postType", "==", "SUgram")];
      if (topicId) base.push(where("topicId", "==", topicId));
      const order = (phase: string): QueryConstraint[] => phase === "hot" ? [orderBy("trendingScore", "desc"), orderBy("createdAt", "desc")]
        : phase === "top" ? [orderBy("upvotes", "desc"), orderBy("createdAt", "desc")]
        : [orderBy("createdAt", "desc")];
      const page = async () => {
        const { phase, last } = cursor.current;
        const snap = await getDocs(query(collection(db, "posts"), ...base, ...order(phase), ...(last ? [startAfter(last)] : []), limit(PAGE)));
        cursor.current.last = snap.docs[snap.docs.length - 1] || last;
        return snap;
      };
      let snap = await page();
      let docs = snap.docs;
      let more = snap.docs.length === PAGE;
      if (cursor.current.phase === "hot" && !more) {
        cursor.current = { phase: "new", last: null };
        snap = await page();
        docs = [...docs, ...snap.docs];
        more = snap.docs.length === PAGE;
      }
      const fresh = docs.map((d) => ({ id: d.id, ...d.data(), myVote: 0 }) as PostData);
      setThreads((prev) => {
        const kept = reset ? [] : prev;
        return [...kept, ...fresh.filter((t) => !kept.some((k) => k.id === t.id)).filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i)];
      });
      setHasMore(more);
      if (user && fresh.length) {
        const votes = await Promise.all(fresh.map((t) => getDoc(doc(db, `posts/${t.id}/votes`, user.uid)).then((v) => [t.id, v.data()?.value === 1] as const).catch(() => [t.id, false] as const)));
        const mine = new Set(votes.filter(([, v]) => v).map(([id]) => id));
        if (mine.size) setThreads((prev) => prev.map((t) => (mine.has(t.id) ? { ...t, myVote: 1 } : t)));
      }
    } catch (e) {
      console.error(e);
      setHasMore(false);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [sort, topicId, user]);

  useEffect(() => {
    setThreads([]);
    setHasMore(true);
    fetchPage(true);
  }, [fetchPage]);

  useEffect(() => {
    const target = observerTarget.current;
    if (!target) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && hasMore && !loadingRef.current) fetchPage(false);
    }, { rootMargin: "300px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [fetchPage, hasMore]);

  const update = (id: string, changes: Partial<PostData>) => setThreads((prev) => prev.map((t) => (t.id === id ? { ...t, ...changes } : t)));
  const topicById = (id?: string) => topics?.find((t) => t.id === id);

  return (
    <div>
      <FilterChips label="Sort" value={sort} onChange={(v) => setSort(v as ThreadSort)} options={THREAD_SORTS.map((s) => ({ ...s }))} />
      <ul className="mt-4 divide-y divide-border">
        {threads.map((t) => (
          <ThreadRow key={t.id} thread={t} showTopic={!topicId} topic={topicById(t.topicId)}
            onUpvote={() => (user ? toggleThreadUpvote(user.uid, t, (c) => update(t.id, c)) : toast.error("Sign in first."))} />
        ))}
      </ul>
      {loading && (
        <div className="space-y-3 py-4">{[1, 2, 3].map((i) => <div key={i} className="h-20 animate-pulse rounded-2xl bg-secondary" />)}</div>
      )}
      {!loading && threads.length === 0 && (
        <EmptyState title="No threads yet" description="Start the first one: ask a question or share what you think." action={onNewThread ? { label: "Start a thread", onClick: onNewThread } : undefined} />
      )}
      <div ref={observerTarget} className="h-8" />
    </div>
  );
}

function ThreadRow({ thread, showTopic, topic, onUpvote }: { thread: PostData; showTopic: boolean; topic?: Topic; onUpvote: () => void }) {
  const router = useRouter();
  const href = `/sugram/thread/${thread.id}`;
  const replies = thread.commentCount || 0;
  return (
    <li className="group flex gap-3 py-4 first:pt-1">
      <div className="pt-0.5">
        <UpvoteButton count={thread.upvotes || 0} voted={thread.myVote === 1} onClick={onUpvote} />
      </div>
      <div className="min-w-0 flex-1 cursor-pointer" onClick={() => router.push(href)}>
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {showTopic && (
            <Link href={`/sugram/${thread.topicId || "general"}`} onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1.5 font-semibold text-foreground/80 hover:underline">
              <span className="size-2 rounded-full" style={{ background: topicColor(topic) }} />
              {topic?.name || thread.topicName || "General"}
            </Link>
          )}
          {showTopic && <span aria-hidden>·</span>}
          <span>{thread.authorName}</span>
          {thread.createdAt?.toDate && <><span aria-hidden>·</span><span>{timeAgo(thread.createdAt.toDate())}</span></>}
        </p>
        <Link href={href} className="mt-1 block">
          {thread.title ? (
            <>
              <h3 className="font-semibold leading-snug text-balance transition-colors group-hover:text-primary">{thread.title}</h3>
              {thread.content && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{thread.content}</p>}
            </>
          ) : (
            <p className="line-clamp-3 leading-snug transition-colors group-hover:text-primary">{thread.content}</p>
          )}
        </Link>
        <p className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
          <MessageSquare className="size-4" /> {replies ? `${replies} ${replies === 1 ? "reply" : "replies"}` : "No replies yet"}
        </p>
      </div>
    </li>
  );
}
