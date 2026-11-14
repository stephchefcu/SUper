"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { collection, doc, getDoc, getDocs, limit, orderBy, query, startAfter, where, type QueryConstraint, type QueryDocumentSnapshot } from "firebase/firestore";
import { Check, MessageSquare } from "lucide-react";
import { toast } from "sonner";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { EmptyState } from "@/components/empty-state";
import { FilterChips } from "@/components/category-filter";
import { StorageImage } from "@/components/storage-image";
import { timeAgo } from "@/lib/time";
import { searchWords } from "@/lib/search";
import { seenReplies } from "@/lib/sugram-seen";
import { THREAD_SORTS, topicColor, type ThreadSort, type Topic } from "@/lib/topics";
import type { PostData } from "@/components/community/feed";
import { VoteControl, netScore, votePost } from "@/components/vote-control";
import { t } from "@/i18n/translate";
import { useBlockedIds } from "@/lib/people";

const PAGE = 20;
const SEARCH_LIMIT = 50;

/**
 * Threads in one topic, or in every topic (`topicId` undefined). `followed` (the SUgram home) adds a
 * Following filter; `search` replaces the list with the threads whose titles match every word.
 */
export function ThreadList({ topicId, topics, onNewThread, followed, search = "" }: {
  topicId?: string; topics?: Topic[] | null; onNewThread?: () => void; followed?: Set<string> | null; search?: string;
}) {
  const { user } = useAuth();
  const blocked = useBlockedIds();
  const [sort, setSort] = useState<ThreadSort>("hot");
  const [threads, setThreads] = useState<PostData[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  // Hot only ranks the last week's threads (trendingScore); after them the list carries on with New.
  const cursor = useRef<{ phase: "hot" | "new" | "top" | "unanswered" | "following"; last: QueryDocumentSnapshot | null }>({ phase: "hot", last: null });
  const loadingRef = useRef(false);
  const observerTarget = useRef<HTMLDivElement>(null);

  const words = searchWords(search);
  const searchKey = words.join(" ");
  // At most 30 topics fit one "in" query; the most recently followed beyond that are left out.
  const followedKey = [...(followed || [])].slice(0, 30).sort().join(",");
  const following = sort === "following" && !searchKey;

  const fetchPage = useCallback(async (reset: boolean) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    if (reset) cursor.current = { phase: sort, last: null };
    try {
      const base: QueryConstraint[] = [where("isDeleted", "==", false), where("isQuarantined", "==", false), where("postType", "==", "SUgram")];
      if (topicId) base.push(where("topicId", "==", topicId));
      let docs: QueryDocumentSnapshot[] = [];
      let more = false;

      if (searchKey) {
        // Search: the longest word narrows the query, every word must start one of the title's words.
        const ws = searchKey.split(" ");
        const key = ws.reduce((a, b) => (b.length > a.length ? b : a));
        const snap = await getDocs(query(collection(db, "posts"), ...base, where("searchTerms", "array-contains", key), limit(SEARCH_LIMIT)));
        docs = snap.docs.filter((d) => {
          const terms: unknown = d.data().searchTerms;
          return Array.isArray(terms) && ws.every((w) => terms.includes(w));
        }).sort((a, b) => (b.data().createdAt?.toMillis?.() ?? 0) - (a.data().createdAt?.toMillis?.() ?? 0));
      } else if (following && !followedKey) {
        docs = [];
      } else {
        const order = (phase: string): QueryConstraint[] => phase === "hot" ? [orderBy("trendingScore", "desc"), orderBy("createdAt", "desc")]
          : phase === "top" ? [orderBy("score", "desc"), orderBy("createdAt", "desc")]
          : phase === "unanswered" ? [where("bestAnswerId", "==", null), orderBy("createdAt", "desc")]
          : phase === "following" ? [where("topicId", "in", followedKey.split(",")), orderBy("createdAt", "desc")]
          : [orderBy("createdAt", "desc")];
        const page = async () => {
          const { phase, last } = cursor.current;
          const snap = await getDocs(query(collection(db, "posts"), ...base, ...order(phase), ...(last ? [startAfter(last)] : []), limit(PAGE)));
          cursor.current.last = snap.docs[snap.docs.length - 1] || last;
          return snap;
        };
        let snap = await page();
        docs = snap.docs;
        more = snap.docs.length === PAGE;
        if (cursor.current.phase === "hot" && !more) {
          cursor.current = { phase: "new", last: null };
          snap = await page();
          docs = [...docs, ...snap.docs];
          more = snap.docs.length === PAGE;
        }
      }

      const fresh = docs.map((d) => ({ id: d.id, ...d.data(), myVote: 0 }) as PostData);
      setThreads((prev) => {
        const kept = reset ? [] : prev;
        return [...kept, ...fresh.filter((t) => !kept.some((k) => k.id === t.id)).filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i)];
      });
      setHasMore(more);
      if (user && fresh.length) {
        const votes = await Promise.all(fresh.map((t) => getDoc(doc(db, `posts/${t.id}/votes`, user.uid)).then((v) => [t.id, v.data()?.value || 0] as const).catch(() => [t.id, 0] as const)));
        const mine = new Map(votes.filter(([, v]) => v));
        if (mine.size) setThreads((prev) => prev.map((t) => (mine.has(t.id) ? { ...t, myVote: mine.get(t.id) } : t)));
      }
    } catch (e) {
      console.error(e);
      setHasMore(false);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [sort, topicId, user, searchKey, following, followedKey]);

  // A short pause while typing a search, so each keystroke doesn't query.
  useEffect(() => {
    setThreads([]);
    setHasMore(true);
    const timer = setTimeout(() => fetchPage(true), searchKey ? 300 : 0);
    return () => clearTimeout(timer);
  }, [fetchPage, searchKey]);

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
  const sorts: ThreadSort[] = [...THREAD_SORTS, ...(followed?.size ? ["following" as const] : [])];

  const empty = searchKey ? { title: t("sugram.searchEmpty", { query: search.trim() }), description: t("sugram.searchHint") }
    : sort === "following" ? { title: t("sugram.noThreads"), description: t("sugram.followingEmpty") }
    : sort === "unanswered" ? { title: t("sugram.noThreads"), description: t("sugram.unansweredEmpty") }
    : { title: t("sugram.noThreads"), description: t("sugram.noThreadsHint") };

  return (
    <div>
      {!searchKey && (
        <FilterChips label={t("sugram.sortLabel")} value={sort} onChange={(v) => setSort(v as ThreadSort)} options={sorts.map((s) => ({ value: s, label: t(`sugram.sort.${s}`) }))} />
      )}
      <ul className="mt-4 divide-y divide-border">
        {threads.filter((th) => !blocked.has(th.authorId)).map((th) => (
          <ThreadRow key={th.id} thread={th} showTopic={!topicId} topic={topicById(th.topicId)}
            onVote={(v) => (user ? votePost(user.uid, th, v, (c) => update(th.id, c)) : toast.error(t("eventForm.signIn")))} />
        ))}
      </ul>
      {loading && (
        <div className="space-y-3 py-4">{[1, 2, 3].map((i) => <div key={i} className="h-20 animate-pulse rounded-2xl bg-secondary" />)}</div>
      )}
      {!loading && threads.length === 0 && (
        <EmptyState title={empty.title} description={empty.description}
          action={onNewThread && !searchKey && sort !== "following" ? { label: t("sugram.startThread"), onClick: onNewThread } : undefined} />
      )}
      <div ref={observerTarget} className="h-8" />
    </div>
  );
}

function ThreadRow({ thread, showTopic, topic, onVote }: { thread: PostData; showTopic: boolean; topic?: Topic; onVote: (v: 1 | -1) => void }) {
  const router = useRouter();
  const href = `/sugram/thread/${thread.id}`;
  const replies = thread.commentCount || 0;
  // A dot when the thread has replies you haven't seen (only for threads you've opened here before).
  const seen = seenReplies(thread.id);
  const unseen = seen !== null && replies > seen;
  const photo: string | undefined = thread.media?.[0]?.url;
  const lastReply = thread.lastReplyAt?.toDate?.() as Date | undefined;
  return (
    <li className="group flex gap-3 py-4 first:pt-1">
      <div className="pt-0.5">
        <VoteControl score={netScore(thread)} myVote={thread.myVote || 0} onVote={onVote} />
      </div>
      <div className="min-w-0 flex-1 cursor-pointer" onClick={() => router.push(href)}>
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {showTopic && (
            <Link href={`/sugram/${thread.topicId || "general"}`} onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1.5 font-semibold text-foreground/80 hover:underline">
              <span className="size-2 rounded-full" style={{ background: topicColor(topic) }} />
              {topic?.name || thread.topicName || t("sugram.general")}
            </Link>
          )}
          {showTopic && <span aria-hidden>·</span>}
          <span>{thread.authorName}</span>
          {thread.createdAt?.toDate && <><span aria-hidden>·</span><span>{timeAgo(thread.createdAt.toDate())}</span></>}
        </p>
        <Link href={href} className="mt-1 flex items-start gap-2">
          {unseen && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" role="img" aria-label={t("sugram.newReplies")} title={t("sugram.newReplies")} />}
          <span className="min-w-0 flex-1">
            {thread.title ? (
              <>
                <span className="block font-semibold leading-snug text-balance transition-colors group-hover:text-primary">{thread.title}</span>
                {thread.content && <span className="mt-1 line-clamp-2 block text-sm text-muted-foreground">{thread.content}</span>}
              </>
            ) : (
              <span className="line-clamp-3 block leading-snug transition-colors group-hover:text-primary">{thread.content}</span>
            )}
          </span>
        </Link>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-muted-foreground">
          {thread.bestAnswerId && (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
              <Check className="size-3" strokeWidth={3} /> {t("sugram.answered")}
            </span>
          )}
          <span className={`inline-flex items-center gap-1.5 ${unseen ? "font-semibold text-foreground" : ""}`}>
            <MessageSquare className="size-4" /> {replies ? t("sugram.replies", { count: replies }) : t("sugram.noReplies")}
          </span>
          {replies > 0 && lastReply && <span className="text-xs font-normal">{t("sugram.lastReply", { time: timeAgo(lastReply) })}</span>}
        </p>
      </div>
      {photo && (
        <Link href={href} className="relative size-16 shrink-0 overflow-hidden rounded-xl bg-secondary sm:size-20" tabIndex={-1} aria-hidden>
          <StorageImage src={photo} alt="" size={80} />
        </Link>
      )}
    </li>
  );
}
