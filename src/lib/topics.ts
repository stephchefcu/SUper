"use client";

// SUgram topics (/topics/{id}): created by admins or requested by students and approved in the
// Approvals Inbox. Each holds threads (posts with postType "SUgram" and its topicId) and a live chat.
import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "./firebase";

export interface Topic {
  id: string;
  name: string;
  description?: string;
  color?: string;
  threadCount?: number;
  followerCount?: number;
  archived?: boolean;
  approvalStatus?: string;
}

export const GENERAL_TOPIC = "general";
const FALLBACK_COLOR = "#44474F";
export const topicColor = (t?: Pick<Topic, "color"> | null) => t?.color || FALLBACK_COLOR;

// Open topics, General first, then the busiest. null while loading.
export function useTopics(): Topic[] | null {
  const [topics, setTopics] = useState<Topic[] | null>(null);
  useEffect(() => onSnapshot(
    query(collection(db, "topics"), where("approvalStatus", "==", "Approved")),
    (snap) => setTopics(snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as Topic)
      .filter((t) => !t.archived)
      .sort((a, b) => Number(b.id === GENERAL_TOPIC) - Number(a.id === GENERAL_TOPIC)
        || (b.threadCount || 0) - (a.threadCount || 0) || a.name.localeCompare(b.name))),
    () => setTopics([]),
  ), []);
  return topics;
}

// Thread sorts, Reddit's names: Hot (precomputed trendingScore), New, Top (most upvoted), then
// Unanswered (no best answer yet, newest first). "following" (threads in the topics you follow) is
// offered on the SUgram home when you follow any. Shown as sugram.sort.{value}.
export const THREAD_SORTS = ["hot", "new", "top", "unanswered"] as const;
export type ThreadSort = (typeof THREAD_SORTS)[number] | "following";

// The topics this student follows (users/{uid}/following/topic_{id}). null while loading.
export function useFollowedTopics(uid?: string): Set<string> | null {
  const [ids, setIds] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!uid) return setIds(new Set());
    return onSnapshot(query(collection(db, "users", uid, "following"), where("targetType", "==", "topic")),
      (snap) => setIds(new Set(snap.docs.map((d) => d.data().targetId as string))),
      () => setIds(new Set()));
  }, [uid]);
  return ids;
}

/** Follows or unfollows a topic; resolves to whether it's now followed. */
export async function toggleTopicFollow(topicId: string): Promise<boolean> {
  const res = await httpsCallable<object, { following: boolean }>(functions, "toggleFollow")({ targetId: topicId, targetType: "topic" });
  return res.data.following;
}
