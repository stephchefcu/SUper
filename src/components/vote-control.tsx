"use client";

import { useEffect, useState } from "react";
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { ArrowBigDown, ArrowBigUp, Heart } from "lucide-react";
import { toast } from "sonner";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { t } from "@/i18n/translate";

// Up and down votes with the score between them (upvotes minus downvotes), for SUgram threads and
// replies and Community posts and comments. Tapping your own vote again takes it back.
export function VoteControl({ score, myVote, onVote, size = "md" }: {
  score: number; myVote: number; onVote: (value: 1 | -1) => void; size?: "sm" | "md";
}) {
  const icon = size === "md" ? "size-5" : "size-4";
  const button = `btn-spring flex items-center justify-center rounded-full transition-colors hover:bg-background ${size === "md" ? "size-8" : "size-7"}`;
  const click = (value: 1 | -1) => (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); onVote(value); };
  return (
    <div className="inline-flex items-center gap-0.5 rounded-full bg-secondary p-0.5">
      <button type="button" onClick={click(1)} aria-label={myVote === 1 ? t("vote.removeUp") : t("vote.up")} aria-pressed={myVote === 1}
        className={`${button} ${myVote === 1 ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}>
        <ArrowBigUp className={icon} fill={myVote === 1 ? "currentColor" : "none"} />
      </button>
      <span className={`min-w-4 text-center font-semibold tabular-nums ${size === "md" ? "text-sm" : "text-xs"} ${myVote ? "text-primary" : ""}`}>{score}</span>
      <button type="button" onClick={click(-1)} aria-label={myVote === -1 ? t("vote.removeDown") : t("vote.down")} aria-pressed={myVote === -1}
        className={`${button} ${myVote === -1 ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}>
        <ArrowBigDown className={icon} fill={myVote === -1 ? "currentColor" : "none"} />
      </button>
    </div>
  );
}

type Votable = { id: string; myVote?: number; upvotes?: number; downvotes?: number };

// Votes on a post (thread or Community post): the counts change at once, onPostVote keeps the real ones.
export async function votePost(uid: string, post: Votable, value: 1 | -1, update: (changes: Partial<Votable>) => void) {
  const current = post.myVote || 0;
  const next = current === value ? 0 : value;
  update({
    myVote: next,
    upvotes: (post.upvotes || 0) + (next === 1 ? 1 : 0) - (current === 1 ? 1 : 0),
    downvotes: (post.downvotes || 0) + (next === -1 ? 1 : 0) - (current === -1 ? 1 : 0),
  });
  const ref = doc(db, `posts/${post.id}/votes`, uid);
  try {
    if (next === 0) await deleteDoc(ref);
    else await setDoc(ref, { userId: uid, value: next, createdAt: serverTimestamp() });
  } catch {
    update({ myVote: current, upvotes: post.upvotes, downvotes: post.downvotes });
    toast.error(t("thread.voteFailed"));
  }
}

// A heart and its count, for Community posts: likes only, no dislikes. A like is the same vote doc
// as a SUgram upvote (value 1), so onPostVote counts it in upvotes; the viewer's own like is read
// once per post. Tapping again takes it back.
export function LikeButton({ post }: { post: Votable }) {
  const { user } = useAuth();
  const [state, setState] = useState<Votable>(post);
  useEffect(() => {
    if (!user) return;
    getDoc(doc(db, `posts/${post.id}/votes`, user.uid))
      .then((v) => setState((s) => ({ ...s, myVote: v.data()?.value === 1 ? 1 : 0 })))
      .catch(() => {});
  }, [post.id, user]);
  const liked = state.myVote === 1;
  const count = state.upvotes || 0;
  return (
    <button type="button" aria-pressed={liked} aria-label={liked ? t("vote.unlike") : t("vote.like")}
      onClick={(e) => { e.stopPropagation(); if (user) votePost(user.uid, state, 1, (changes) => setState((s) => ({ ...s, ...changes }))); }}
      className={`btn-spring inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold transition-colors hover:bg-secondary ${liked ? "text-primary" : "text-muted-foreground hover:text-foreground"}`}>
      <Heart className={`size-4 ${liked ? "animate-ws-pop motion-reduce:animate-none" : ""}`} fill={liked ? "currentColor" : "none"} />
      {count > 0 ? <span className="tabular-nums" aria-label={t("vote.likes", { count })}>{count}</span> : t("vote.like")}
    </button>
  );
}

export const netScore = (item: { id: string; upvotes?: number; downvotes?: number }) => (item.upvotes || 0) - (item.downvotes || 0);
