"use client";

import { Suspense, use, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { doc, onSnapshot } from "firebase/firestore";
import { Bell, BellRing, MessagesSquare, PenSquare } from "lucide-react";
import { toast } from "sonner";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageMessage, TITLE_CLASS } from "@/components/page-header";
import { CoverArt } from "@/components/event-card";
import { ThreadList } from "@/components/sugram/thread-list";
import { TopicChat } from "@/components/sugram/topic-chat";
import { TopicNav } from "@/components/sugram/topic-nav";
import { NewThreadDialog, RequestTopicDialog } from "@/components/sugram/dialogs";
import { GENERAL_TOPIC, toggleTopicFollow, topicColor, useFollowedTopics, useTopics, type Topic } from "@/lib/topics";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";

// One SUgram topic: its threads, and its live chat (/sugram/{topic}?tab=chat).
export default function TopicPage(props: { params: Promise<{ topic: string }> }) {
  const { topic } = use(props.params);
  return <Suspense><TopicView topicId={decodeURIComponent(topic)} /></Suspense>;
}

function TopicView({ topicId }: { topicId: string }) {
  const router = useRouter();
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const tab = searchParams.get("tab") === "chat" ? "chat" : "threads";
  const topics = useTopics();
  const followed = useFollowedTopics(user?.uid);
  const [followBusy, setFollowBusy] = useState(false);
  const [topic, setTopic] = useState<Topic | null | undefined>(undefined);
  const [composing, setComposing] = useState(false);
  const [requesting, setRequesting] = useState(false);

  useEffect(() => onSnapshot(doc(db, "topics", topicId),
    (snap) => setTopic(snap.exists() ? { id: snap.id, ...snap.data() } as Topic
      : topicId === GENERAL_TOPIC ? { id: GENERAL_TOPIC, name: "General", approvalStatus: "Approved" } : null),
    () => setTopic(null)), [topicId]);

  if (topic === undefined) return <PageMessage>{t("common.loading")}</PageMessage>;
  if (topic === null) return <PageMessage>{t("sugram.topicMissing")}</PageMessage>;
  if (topic.approvalStatus !== "Approved") {
    return <PageMessage>{topic.approvalStatus === "Rejected" ? t("sugram.topicRejected", { name: topic.name }) : t("sugram.topicPending", { name: topic.name })}</PageMessage>;
  }
  const open = !topic.archived;
  const isFollowing = !!followed?.has(topicId);
  // New threads here are notified to followers; following counts don't need the user's own count.
  const toggleFollow = async () => {
    if (!user) return toast.error(t("eventForm.signIn"));
    setFollowBusy(true);
    try {
      const now = await toggleTopicFollow(topicId);
      toast.success(now ? t("sugram.followed", { name: topic.name }) : t("sugram.unfollowed", { name: topic.name }));
    } catch (e) {
      toast.error(errorText(e, t("sugram.followFailed")));
    } finally {
      setFollowBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
        <TopicNav topics={topics} followed={followed} activeId={topicId} onRequest={() => setRequesting(true)} />
        <div className="min-w-0 space-y-6">
          <header className="relative isolate overflow-hidden rounded-3xl px-5 pt-16 pb-5 text-white sm:px-7 sm:pt-20">
            <div className="absolute inset-0 -z-10"><CoverArt color={topicColor(topic)} word={topic.name} /></div>
            {open && followed !== null && (
              <Button size="sm" onClick={toggleFollow} loading={followBusy} aria-pressed={isFollowing}
                className={`absolute top-4 right-4 sm:top-5 sm:right-5 ${isFollowing ? "bg-white/20 text-white hover:bg-white/30" : "bg-white text-foreground hover:bg-white/90"}`}>
                {isFollowing ? <BellRing data-icon="inline-start" /> : <Bell data-icon="inline-start" />}
                {isFollowing ? t("sugram.following") : t("sugram.follow")}
              </Button>
            )}
            <h1 className={`text-[28px] leading-tight md:text-4xl ${TITLE_CLASS}`}>{topic.name}</h1>
            {topic.description && <p className="mt-1.5 max-w-xl text-white/85">{topic.description}</p>}
            {/* Counts only when there are some: a stored 0 can lag behind the threads (the nightly
                recount corrects it), and the list below already says when there are none. */}
            {(!!topic.threadCount || !!topic.followerCount || !open) && (
              <p className="mt-3 text-sm font-medium text-white/75">
                {[
                  topic.threadCount ? t("sugram.threadCount", { count: topic.threadCount }) : "",
                  topic.followerCount ? t("sugram.followers", { count: topic.followerCount }) : "",
                  open ? "" : t("sugram.archived"),
                ].filter(Boolean).join(" · ")}
              </p>
            )}
          </header>

          <div className="flex items-center justify-between gap-3">
            <Tabs value={tab} onValueChange={(v) => router.replace(`/sugram/${topicId}${v === "chat" ? "?tab=chat" : ""}`, { scroll: false })}>
              <TabsList>
                <TabsTrigger value="threads">{t("sugram.threads")}</TabsTrigger>
                <TabsTrigger value="chat"><MessagesSquare data-icon="inline-start" /> {t("sugram.chat")}</TabsTrigger>
              </TabsList>
            </Tabs>
            {open && tab === "threads" && (
              <Button onClick={() => setComposing(true)}><PenSquare data-icon="inline-start" /> {t("sugram.newThread")}</Button>
            )}
          </div>

          {tab === "chat" ? (
            open ? <TopicChat topicId={topicId} topicName={topic.name} /> : <PageMessage>{t("sugram.chatClosed")}</PageMessage>
          ) : (
            <ThreadList topicId={topicId} topics={topics} onNewThread={open ? () => setComposing(true) : undefined} />
          )}
        </div>
      </div>
      <NewThreadDialog open={composing} onOpenChange={setComposing} topics={topics} topicId={topicId} />
      <RequestTopicDialog open={requesting} onOpenChange={setRequesting} />
    </div>
  );
}
