"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { collection, deleteDoc, doc, getDoc, onSnapshot, orderBy, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { Check, CornerDownRight, Flag, MessageSquare, Minus, Plus, Share2 } from "lucide-react";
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
import { markSeen } from "@/lib/sugram-seen";
import type { AnyDoc } from "@/lib/types";
import { t } from "@/i18n/translate";
import { useBlockedIds } from "@/lib/people";

const MAX_INDENT = 6; // deeper replies keep this indent so phones stay readable

type Reply = AnyDoc & { children: Reply[] };

/** A SUgram thread: the post, then its replies as a tree (replies to replies to replies…). */
export function ThreadView({ threadId }: { threadId: string }) {
  const { user } = useAuth();
  const router = useRouter();
  const [thread, setThread] = useState<PostData | null | undefined>(undefined);
  const [myVote, setMyVote] = useState(0);

  // Live, so a best answer picked or a reply arriving shows at once (and the "seen" count stays right).
  useEffect(() => onSnapshot(doc(db, "posts", threadId), (snap) => {
    const data = snap.data();
    if (!snap.exists() || !data || data.isDeleted) return setThread(null);
    setThread((prev) => ({ ...(prev || {}), id: snap.id, ...data }) as PostData);
  }, () => setThread(null)), [threadId]);

  useEffect(() => {
    if (!user) return;
    getDoc(doc(db, `posts/${threadId}/votes`, user.uid)).then((v) => setMyVote(v.data()?.value || 0)).catch(() => {});
  }, [threadId, user]);

  // The replies seen now, so the list doesn't show this thread as having new ones.
  const replies = thread?.commentCount || 0;
  useEffect(() => { if (thread) markSeen(threadId, replies); }, [thread, threadId, replies]);

  if (thread === undefined) return <PageMessage>{t("common.loading")}</PageMessage>;
  if (thread === null) return <PageMessage>{t("thread.missing")}</PageMessage>;

  const shown: PostData = { ...thread, myVote };
  const update = (changes: Partial<PostData>) => {
    if ("myVote" in changes) setMyVote(changes.myVote || 0);
    setThread((th) => (th ? { ...th, ...changes } : th));
  };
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
  const topicHref = `/sugram/${thread.topicId || "general"}`;

  return (
    <PostUpdateContext.Provider value={(_, changes) => update(changes)}>
      <div className="mx-auto max-w-3xl space-y-6">
        <BackLink href={topicHref} label={thread.topicName || t("sugram.general")} />
        <article className="space-y-4">
          <PostHeader post={shown} onFlag={report} onDeleted={() => router.push(topicHref)} />
          {thread.bestAnswerId && (
            <p className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
              <Check className="size-3.5" strokeWidth={3} /> {t("sugram.answered")}
            </p>
          )}
          {thread.title && <h1 className={`text-2xl leading-tight md:text-[28px] ${TITLE_CLASS}`}>{thread.title}</h1>}
          {thread.content && <p className="text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"><MentionText text={thread.content} /></p>}
          {thread.media?.length > 0 && (
            <div className="max-w-md overflow-hidden rounded-2xl"><MediaCarousel media={thread.media} sizes="448px" /></div>
          )}
          <div className="flex items-center gap-2">
            <VoteControl score={netScore(shown)} myVote={myVote}
              onVote={(v) => (user ? votePost(user.uid, shown, v, update) : toast.error(t("eventForm.signIn")))} />
            <span className="inline-flex items-center gap-1.5 px-2 text-sm font-medium text-muted-foreground">
              <MessageSquare className="size-4" /> {replies}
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
  const blocked = useBlockedIds(); // replies by people I blocked are hidden
  const [comments, setComments] = useState<AnyDoc[] | null>(null);
  const [sort, setSort] = useState<"top" | "new">("top");
  const [replyingTo, setReplyingTo] = useState<string | null>(null); // a comment id, or "thread"
  const [editing, setEditing] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [myVotes, setMyVotes] = useState<Record<string, number>>({});
  const [bestBusy, setBestBusy] = useState<string | null>(null);
  // This viewer's vote change, shown until the server counts catch up (base = the score it was made on).
  const [voteShift, setVoteShift] = useState<Record<string, { base: number; delta: number }>>({});
  const isAuthor = !!user && user.uid === thread.authorId;
  const bestId: string | null = thread.bestAnswerId || null;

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

  const { tree, byId } = useMemo(() => {
    const byId = new Map<string, Reply>((comments || []).filter((c) => !blocked.has(c.authorId)).map((c) => [c.id, { ...c, children: [] }]));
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
    return { tree: roots, byId };
  }, [comments, sort, blocked]);

  const best = bestId ? byId.get(bestId) : undefined;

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

  // The thread's author picks (or clears) the reply that answered the question.
  const toggleBest = async (c: AnyDoc) => {
    const clearing = c.id === bestId;
    setBestBusy(c.id);
    try {
      await httpsCallable(functions, "setBestAnswer")({ postId: thread.id, commentId: clearing ? null : c.id });
      if (!clearing) toast.success(t("thread.bestMarked"));
    } catch (e) {
      toast.error(errorText(e, t("thread.bestFailed")));
    } finally {
      setBestBusy(null);
    }
  };

  const remove = async (c: AnyDoc) => {
    if (!await confirmAction({ title: t("thread.deleteReplyTitle"), description: t("thread.deleteReplyBody"), confirmLabel: t("thread.delete"), destructive: true })) return;
    try {
      await httpsCallable(functions, "deleteComment")({ postId: thread.id, commentId: c.id });
      toast.success(t("thread.replyDeleted"));
    } catch (e) {
      toast.error(errorText(e, t("thread.deleteFailed")));
    }
  };

  const toggle = (id: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const count = (c: Reply): number => c.children.reduce((n, k) => n + 1 + count(k), 0);
  const jumpTo = (id: string) => document.getElementById(`comment-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });

  // A reply opened from a notification (#comment-…) scrolls into view once the replies are in.
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || !comments?.length || !window.location.hash.startsWith("#comment-")) return;
    scrolled.current = true;
    setTimeout(() => document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
  }, [comments]);

  const action = "rounded-full px-2 py-1.5 hover:bg-secondary hover:text-foreground";
  const renderReply = (c: Reply, depth: number): React.ReactNode => {
    const isCollapsed = collapsed.has(c.id);
    const hidden = count(c);
    const mine = user?.uid === c.authorId;
    const isBest = c.id === bestId;
    // Its parent was deleted: say who it answered.
    const orphan = c.parentId && !byId.has(c.parentId);
    return (
      <li key={c.id} id={`comment-${c.id}`} className="scroll-mt-24">
        <div className="flex gap-2.5">
          <PersonAvatar name={c.authorName} src={c.authorAvatar} size={28} />
          <div className="min-w-0 flex-1 pb-3">
            <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{c.authorName}</span>
              {c.authorId === thread.authorId && <span className="rounded-full bg-primary px-1.5 py-px text-[10px] font-semibold text-primary-foreground" title={t("thread.opTitle")}>{t("thread.op")}</span>}
              {isBest && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-semibold text-primary">
                  <Check className="size-2.5" strokeWidth={3} /> {t("thread.bestAnswer")}
                </span>
              )}
              {c.createdAt?.toDate && <span>· {timeAgo(c.createdAt.toDate())}</span>}
              {c.editedAt && <span>· {t("community.edited")}</span>}
              {isCollapsed && (
                <button type="button" onClick={() => toggle(c.id)} className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                  <Plus className="size-3" /> {hidden ? t("thread.more", { count: hidden }) : t("thread.show")}
                </button>
              )}
            </p>
            {!isCollapsed && (
              <>
                {orphan && c.parentName && (
                  <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <CornerDownRight className="size-3" /> {t("thread.replyingTo", { name: c.parentName })}
                  </p>
                )}
                {editing === c.id ? (
                  <EditReply threadId={thread.id} reply={c} onDone={() => setEditing(null)} />
                ) : (
                  <p className="mt-1 text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"><MentionText text={c.content} /></p>
                )}
                {c.isQuarantined && <p className="mt-1 text-xs font-semibold text-primary">{t("community.heldComment")}</p>}
                {editing !== c.id && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1 text-xs font-semibold text-muted-foreground">
                    <VoteControl size="sm" score={score(c)} myVote={myVotes[c.id] || 0} onVote={(v) => vote(c, v)} />
                    <button type="button" onClick={() => setReplyingTo(replyingTo === c.id ? null : c.id)} className={action}>{t("community.reply")}</button>
                    {isAuthor && !mine && !c.isQuarantined && (
                      <button type="button" onClick={() => toggleBest(c)} disabled={bestBusy === c.id} aria-pressed={isBest}
                        aria-label={isBest ? t("thread.unmarkBest") : t("thread.markBestLabel")}
                        className={`inline-flex items-center gap-1 ${action} ${isBest ? "text-primary" : ""}`}>
                        <Check className="size-3.5" strokeWidth={isBest ? 3 : 2} /> {isBest ? t("thread.unmarkBest") : t("thread.markBest")}
                      </button>
                    )}
                    {c.children.length > 0 && (
                      <button type="button" onClick={() => toggle(c.id)} className={`inline-flex items-center gap-1 ${action}`}>
                        <Minus className="size-3" /> {t("thread.hideReplies")}
                      </button>
                    )}
                    {mine ? (
                      <span className="ml-auto flex items-center">
                        <button type="button" onClick={() => setEditing(c.id)} className={action}>{t("thread.edit")}</button>
                        <button type="button" onClick={() => remove(c)} className={`${action} hover:text-destructive`}>{t("thread.delete")}</button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => report(c)} aria-label={t("thread.reportReply")} className="ml-auto rounded-full p-1.5 hover:bg-secondary hover:text-destructive"><Flag className="size-3.5" /></button>
                    )}
                  </div>
                )}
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

  const othersReplied = !!comments?.some((c) => c.authorId !== thread.authorId && !c.isQuarantined);

  return (
    <section className="space-y-4 border-t border-border pt-6">
      <ReplyBox threadId={thread.id} placeholder={t("thread.addReply")} />

      {/* The best answer, pinned above the conversation (it also stays in its place below). */}
      {best && (
        <div className="rounded-2xl border-2 border-primary/30 bg-primary/[0.04] p-4">
          <p className="mb-2 inline-flex items-center gap-1.5 text-sm font-bold text-primary">
            <span className="flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"><Check className="size-3" strokeWidth={3} /></span>
            {t("thread.bestAnswer")}
          </p>
          <div className="flex gap-2.5">
            <PersonAvatar name={best.authorName} src={best.authorAvatar} size={28} />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold">{best.authorName}</p>
              <p className="mt-1 line-clamp-6 text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"><MentionText text={best.content} /></p>
              <button type="button" onClick={() => jumpTo(best.id)} className="mt-2 text-xs font-semibold text-primary hover:underline">{t("thread.jumpToReply")}</button>
            </div>
          </div>
        </div>
      )}
      {isAuthor && !bestId && othersReplied && thread.postType === "SUgram" && (
        <p className="text-sm text-muted-foreground">{t("thread.bestHint")}</p>
      )}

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

// The author rewrites their reply in place; editComment screens it again.
function EditReply({ threadId, reply, onDone }: { threadId: string; reply: AnyDoc; onDone: () => void }) {
  const [text, setText] = useState<string>(reply.content || "");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const content = text.trim();
    if (!content || saving) return;
    if (content === reply.content) return onDone();
    setSaving(true);
    try {
      const res = await httpsCallable<object, { quarantined: boolean }>(functions, "editComment")({ postId: threadId, commentId: reply.id, content });
      if (res.data.quarantined) toast.info(t("thread.replyHeld"));
      onDone();
    } catch (e) {
      toast.error(errorText(e, t("thread.editFailed")));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="mt-1.5 space-y-2">
      <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} autoFocus aria-label={t("thread.editReply")}
        className="min-h-[76px] resize-none"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
          if (e.key === "Escape") onDone();
        }} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onDone}>{t("common.cancel")}</Button>
        <Button size="sm" onClick={save} loading={saving} disabled={!text.trim() || saving}>{t("thread.save")}</Button>
      </div>
    </div>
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
