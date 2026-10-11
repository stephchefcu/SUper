"use client";

// SUgram topics (/topics/{id}): created by admins or requested by students and approved in the
// Approvals Inbox. Each holds threads (posts with postType "SUgram" and its topicId) and a live chat.
import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "./firebase";

export interface Topic {
  id: string;
  name: string;
  description?: string;
  color?: string;
  threadCount?: number;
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

// Thread sorts, Reddit's names: Hot (precomputed trendingScore), New, Top (most upvoted).
export const THREAD_SORTS = [
  { value: "hot", label: "Hot" },
  { value: "new", label: "New" },
  { value: "top", label: "Top" },
] as const;
export type ThreadSort = (typeof THREAD_SORTS)[number]["value"];
