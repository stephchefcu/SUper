"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { collection, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { MessageSquare } from "lucide-react";
import { useTranslations } from "next-intl";
import { db } from "@/lib/firebase";
import { topicColor, useTopics, type Topic } from "@/lib/topics";
import { useBlockedIds } from "@/lib/people";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = { id: string; [key: string]: any };

/** The hottest SUgram threads (newest ones fill in when few are trending), for the dashboard and Community. */
export function HotThreads({ count = 3, compact = false }: { count?: number; compact?: boolean }) {
  const t = useTranslations("dashboard");
  const [threads, setThreads] = useState<Doc[] | null>(null);
  const topics = useTopics();
  const blocked = useBlockedIds();

  useEffect(() => {
    const visible = [where("isDeleted", "==", false), where("isQuarantined", "==", false), where("postType", "==", "SUgram")];
    // Hot ranks only the last week's threads (trendingScore); the newest fill in when there are few.
    Promise.all([
      getDocs(query(collection(db, "posts"), ...visible, orderBy("trendingScore", "desc"), orderBy("createdAt", "desc"), limit(count))).catch(() => null),
      getDocs(query(collection(db, "posts"), ...visible, orderBy("createdAt", "desc"), limit(count))).catch(() => null),
    ]).then(([hot, recent]) => {
      const seen = new Set<string>();
      setThreads([...(hot?.docs || []), ...(recent?.docs || [])]
        .filter((d) => !seen.has(d.id) && seen.add(d.id)).slice(0, count).map((d) => ({ id: d.id, ...d.data() })));
    });
  }, [count]);

  if (threads === null) {
    return <div className="space-y-3">{Array.from({ length: count }, (_, i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-secondary" />)}</div>;
  }
  if (threads.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("sugramEmpty")}{" "}
        <Link href="/sugram" className="font-semibold text-primary hover:underline">{t("openSugram")}</Link>
      </p>
    );
  }
  return (
    <div className="divide-y divide-border">
      {threads.filter((th) => !blocked.has(th.authorId)).map((th) => <ThreadRow key={th.id} thread={th} topic={topics?.find((tp) => tp.id === th.topicId)} compact={compact} />)}
    </div>
  );
}

// A thread: its topic, title (or the start of its text) and replies.
function ThreadRow({ thread, topic, compact }: { thread: Doc; topic?: Topic; compact: boolean }) {
  const ts = useTranslations("sugram");
  const replies = thread.commentCount || 0;
  return (
    <Link href={`/sugram/thread/${thread.id}`} className={`group block first:pt-0 ${compact ? "py-3" : "py-3.5"}`}>
      <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        <span className="size-2 rounded-full" style={{ background: topicColor(topic) }} />
        {topic?.name || thread.topicName || "General"}
      </p>
      <h3 className={`mt-1 line-clamp-2 font-semibold leading-snug transition-colors group-hover:text-primary ${compact ? "text-sm" : ""}`}>{thread.title || thread.content}</h3>
      <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-muted-foreground">
        <MessageSquare className="size-3.5" /> {replies ? ts("replies", { count: replies }) : ts("noReplies")}
      </p>
    </Link>
  );
}
