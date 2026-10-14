"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { collection, deleteDoc, doc, getDoc, onSnapshot, orderBy, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { Flag, MessageSquare, Minus, Plus, Share2 } from "lucide-react";
import { toast } from "sonner";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { PersonAvatar } from "@/components/person-avatar";
import { MediaCarousel } from "@/components/media-carousel";
import { BackLink, PageMessage, TITLE_CLASS } from "@/components/page-header";
import { FilterChips } from "@/components/category-filter";
import { confirmAction } from "@/components/app-dialogs";
import { MentionText, PostHeader, PostUpdateContext, type PostData } from "@/components/community/feed";
import { VoteControl, netScore, votePost } from "@/components/vote-control";
import { errorText } from "@/lib/errors";
import { timeAgo } from "@/lib/time";
import type { AnyDoc } from "@/lib/types";
import { t } from "@/i18n/translate";

const MAX_INDENT = 6; // deeper replies keep this indent so phones stay readable

type Reply = AnyDoc & { children: Reply[] };

/** A SUgram thread: the post, then its replies as a tree (replies to replies to replies…). */
export function ThreadView({ threadId }: { threadId: string }) {
  const { user } = useAuth();
  const [thread, setThread] = useState<PostData | null | undefined>(undefined);

  useEffect(() => {
    getDoc(doc(db, "posts", threadId))
      .then(async (snap) => {
        const data = snap.data();
        if (!snap.exists() || !data || data.isDeleted) return setThread(null);
        const vote = user ? await getDoc(doc(db, `posts/${threadId}/votes`, user.uid)).catch(() => null) : null;
        setThread({ id: snap.id, ...data, myVote: vote?.data()?.value || 0 });
      })
      .catch(() => setThread(null));
  }, [threadId, user]);

  if (thread === undefined) return <PageMessage>{t("common.loading")}</PageMessage>;
  if (thread === null) return <PageMessage>{t("thread.missing")}</PageMessage>;

  const update = (changes: Partial<PostData>) => setThread((t) => (t ? { ...t, ...changes } : t));
  const report = async () => {
    if (!user) return toast.error(t("eventForm.signIn"));
    if (!await confirmAction({ title: t("thread.reportThreadTitle"), description: t("community.reportBody"), confirmLabel: t("eventInsights.report"), destructive: true })) return;
    try {
      await httpsCallable(functions, "reportContent")({ targetType: "Post", postId: thread.id, reason: "Inappropriate content" });
      toast.success(t("eventInsights.reported"));
    } catch (e) {
      toast.error(errorText(e, t("sugram.reportFailed")));
    }
  };

  return (
    <PostUpdateContext.Provider value={(_, changes) => update(changes)}>
      <div className="mx-auto max-w-3xl space-y-6">
        <BackLink href={`/sugram/${thread.topicId || "general"}`} label={thread.topicName || t("sugram.general")} />
        <article className="space-y-4">
          <PostHeader post={thread} onFlag={report} />
          {thread.title && <h1 className={`text-2xl leading-tight md:text-[28px] ${TITLE_CLASS}`}>{thread.title}</h1>}
          {thread.content && <p className="text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"><MentionText text={thread.content} /></p>}
          {thread.media?.length > 0 && (
            <div className="max-w-md overflow-hidden rounded-2xl"><MediaCarousel media={thread.media} sizes="448px" /></div>
          )}
          <div className="flex items-center gap-2">
            <VoteControl score={netScore(thread)} myVote={thread.myVote || 0}
              onVote={(v) => (user ? votePost(user.uid, thread, v, update) : toast.error(t("eventForm.signIn")))} />
            <span className="inline-flex items-center gap-1.5 px-2 text-sm font-medium text-muted-foreground">
              <MessageSquare className="size-4" /> {thread.commentCount || 0}
            </span>
            <Button variant="ghost" size="icon-sm" aria-label={t("thread.copyLink")} className="ml-auto text-muted-foreground"
              onClick={() => { navigator.clipboard.writeText(window.location.href.split("#")[0]); toast.success(t("thread.linkCopied")); }}>
              <Share2 />
            </Button>
          </div>
        </article>
        <Replies thread={thread} />
      </div>
    </PostUpdateContext.Provider>
  );
}

function Replies({ thread }: { thread: PostData }) {
  const { user } = useAuth();
  const [comments, setComments] = useState<AnyDoc[] | null>(null);
  const [sort, setSort] = useState<"top" | "new">("top");
  const [replyingTo, setReplyingTo] = useState<string | null>(null); // a comment id, or "thread"
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [myVotes, setMyVotes] = useState<Record<string, number>>({});
  // This viewer's vote change, shown until the server counts catch up (base = the score it was made on).
  const [voteShift, setVoteShift] = useState<Record<string, { base: number; delta: number }>>({});

  useEffect(() => {
    const ref = collection(db, `posts/${thread.id}/comments`);
    // Everyone sees visible replies; authors also see their own held ones (the rules allow those only
    // through a query scoped to the author).
    let visible: AnyDoc[] = [];
    let ownHeld: AnyDoc[] = [];
    const publish = () => setComments([...visible, ...ownHeld]);
    const unsubVisible = onSnapshot(query(ref, where("isDeleted", "==", false), where("isQuarantined", "==", false), orderBy("createdAt", "asc")),
      (snap) => { visible = snap.docs.map((d) => ({ id: d.id, ...d.data() })); publish(); },
      () => setComments([]));
    const unsubOwn = user ? onSnapshot(query(ref, where("authorId", "==", user.uid), where("isQuarantined", "==", true)),
      (snap) => { ownHeld = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as AnyDoc).filter((c) => !c.isDeleted); publish(); })
      : () => {};
    return () => { unsubVisible(); unsubOwn(); };
  }, [thread.id, user]);

  // The viewer's own votes on the replies on screen (read once per reply).
  useEffect(() => {
    if (!user || !comments) return;
    const missing = comments.filter((c) => !(c.id in myVotes));
    if (!missing.length) return;
    Promise.all(missing.map((c) => getDoc(doc(db, `posts/${thread.id}/comments/${c.id}/votes`, user.uid)).catch(() => null)))
      .then((snaps) => setMyVotes((v) => {
        const next = { ...v };
        missing.forEach((c, i) => { next[c.id] = snaps[i]?.data()?.value || 0; });
        return next;
      }));
  }, [comments, user, thread.id, myVotes]);

  const score = (c: AnyDoc) => {
    const shift = voteShift[c.id];
    return netScore(c) + (shift && shift.base === netScore(c) ? shift.delta : 0);
  };

  const tree = useMemo(() => {
    if (!comments) return [];
    const byId = new Map<string, Reply>(comments.map((c) => [c.id, { ...c, children: [] }]));
    const roots: Reply[] = [];
    for (const c of byId.values()) {
      const parent = c.parentId ? byId.get(c.parentId) : undefined;
      (parent ? parent.children : roots).push(c);
    }
    const ms = (c: AnyDoc) => c.createdAt?.toMillis?.() ?? Date.now();
    const order = (list: Reply[]) => {
      list.sort((a, b) => sort === "new" ? ms(b) - ms(a) : netScore(b) - netScore(a) || ms(a) - ms(b));
      list.forEach((c) => order(c.children));
    };
    order(roots);
    return roots;
  }, [comments, sort]);

  const vote = async (c: AnyDoc, value: 1 | -1) => {
    if (!user) return toast.error(t("thread.signInToVote"));
    const current = myVotes[c.id] || 0;
    const next = current === value ? 0 : value;
    setMyVotes((v) => ({ ...v, [c.id]: next }));
    setVoteShift((s) => ({ ...s, [c.id]: { base: netScore(c), delta: next - current } }));
    const ref = doc(db, `posts/${thread.id}/comments/${c.id}/votes`, user.uid);
    try {
      if (next === 0) await deleteDoc(ref);
      else await setDoc(ref, { userId: user.uid, value: next, createdAt: serverTimestamp() });
    } catch {
      setMyVotes((v) => ({ ...v, [c.id]: current }));
      setVoteShift((s) => { const n = { ...s }; delete n[c.id]; return n; });
      toast.error(t("thread.voteFailed"));
    }
  };

  const report = async (c: AnyDoc) => {
    if (!user) return toast.error(t("eventForm.signIn"));
    if (!await confirmAction({ title: t("thread.reportReplyTitle"), description: t("community.reportBody"), confirmLabel: t("eventInsights.report"), destructive: true })) return;
    try {
      await httpsCallable(functions, "reportContent")({ targetType: "Comment", postId: thread.id, commentId: c.id, reason: "Inappropriate content" });
      toast.success(t("eventInsights.reported"));
    } catch (e) {
      toast.error(errorText(e, t("sugram.reportFailed")));
    }
  };

  const toggle = (id: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const count = (c: Reply): number => c.children.reduce((n, k) => n + 1 + count(k), 0);

  // A reply opened from a notification (#comment-…) scrolls into view once the replies are in.
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || !comments?.length || !window.location.hash.startsWith("#comment-")) return;
    scrolled.current = true;
    setTimeout(() => document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
  }, [comments]);

  const renderReply = (c: Reply, depth: number): React.ReactNode => {
    const isCollapsed = collapsed.has(c.id);
    const hidden = count(c);
    return (
      <li key={c.id} id={`comment-${c.id}`} className="scroll-mt-24">
        <div className="flex gap-2.5">
          <PersonAvatar name={c.authorName} src={c.authorAvatar} size={28} />
          <div className="min-w-0 flex-1 pb-3">
            <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{c.authorName}</span>
              {c.authorId === thread.authorId && <span className="rounded-full bg-primary px-1.5 py-px text-[10px] font-semibold text-primary-foreground" title={t("thread.opTitle")}>{t("thread.op")}</span>}
              {c.createdAt?.toDate && <span>· {timeAgo(c.createdAt.toDate())}</span>}
              {isCollapsed && (
                <button type="button" onClick={() => toggle(c.id)} className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                  <Plus className="size-3" /> {hidden ? t("thread.more", { count: hidden }) : t("thread.show")}
                </button>
              )}
            </p>
            {!isCollapsed && (
              <>
                <p className="mt-1 text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"><MentionText text={c.content} /></p>
                {c.isQuarantined && <p className="mt-1 text-xs font-semibold text-primary">{t("community.heldComment")}</p>}
                <div className="mt-1.5 flex items-center gap-1 text-xs font-semibold text-muted-foreground">
                  <VoteControl size="sm" score={score(c)} myVote={myVotes[c.id] || 0} onVote={(v) => vote(c, v)} />
                  <button type="button" onClick={() => setReplyingTo(replyingTo === c.id ? null : c.id)} className="rounded-full px-2 py-1.5 hover:bg-secondary hover:text-foreground">{t("community.reply")}</button>
                  {c.children.length > 0 && (
                    <button type="button" onClick={() => toggle(c.id)} className="inline-flex items-center gap-1 rounded-full px-2 py-1.5 hover:bg-secondary hover:text-foreground">
                      <Minus className="size-3" /> {t("thread.hideReplies")}
                    </button>
                  )}
                  {user?.uid !== c.authorId && (
                    <button type="button" onClick={() => report(c)} aria-label={t("thread.reportReply")} className="ml-auto rounded-full p-1.5 hover:bg-secondary hover:text-destructive"><Flag className="size-3.5" /></button>
                  )}
                </div>
                {replyingTo === c.id && (
                  <ReplyBox threadId={thread.id} parent={c} autoFocus onDone={() => setReplyingTo(null)} />
                )}
              </>
            )}
          </div>
        </div>
        {!isCollapsed && c.children.length > 0 && (
          <ul className={depth < MAX_INDENT ? "ml-[13px] border-l-2 border-border pl-3.5 sm:pl-4" : ""}>
            {c.children.map((k) => renderReply(k, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <section className="space-y-4 border-t border-border pt-6">
      <ReplyBox threadId={thread.id} placeholder={t("thread.addReply")} />
      {comments && comments.length > 1 && (
        <FilterChips label={t("thread.sortReplies")} value={sort} onChange={(v) => setSort(v as "top" | "new")}
          options={[{ value: "top", label: t("sugram.sort.top") }, { value: "new", label: t("sugram.sort.new") }]} />
      )}
      {comments === null ? (
        <div className="space-y-3">{[1, 2].map((i) => <div key={i} className="h-16 animate-pulse rounded-2xl bg-secondary" />)}</div>
      ) : comments.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("thread.noReplies")}</p>
      ) : (
        <ul>{tree.map((c) => renderReply(c, 1))}</ul>
      )}
    </section>
  );
}

// Writes a reply (to the thread, or to a reply). createComment screens it; the listener shows it.
function ReplyBox({ threadId, parent, placeholder, autoFocus, onDone }: {
  threadId: string; parent?: AnyDoc; placeholder?: string; autoFocus?: boolean; onDone?: () => void;
}) {
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  const send = async () => {
    const content = text.trim();
    if (!user) return toast.error(t("eventForm.signIn"));
    if (!content || sending) return;
    setSending(true);
    try {
      const res = await httpsCallable<object, { quarantined: boolean }>(functions, "createComment")({
        postId: threadId, content, parentId: parent?.id || null, parentName: parent?.authorName || null,
      });
      setText("");
      if (res.data.quarantined) toast.info(t("thread.replyHeld"));
      onDone?.();
    } catch (e) {
      toast.error(errorText(e, t("thread.replyFailed")));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mt-2 space-y-2">
      <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} autoFocus={autoFocus}
        placeholder={placeholder || (parent?.authorName ? t("thread.replyTo", { name: parent.authorName }) : t("thread.addReply"))} aria-label={placeholder || t("thread.writeReply")}
        className="min-h-[76px] resize-none"
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }} />
      <div className="flex justify-end gap-2">
        {onDone && <Button variant="ghost" size="sm" onClick={onDone}>{t("common.cancel")}</Button>}
        <Button size="sm" onClick={send} loading={sending} disabled={!text.trim() || sending}>{t("community.reply")}</Button>
      </div>
    </div>
  );
}
