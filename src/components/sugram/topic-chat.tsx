"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { collection, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { Flag, Send } from "lucide-react";
import { toast } from "sonner";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PersonAvatar } from "@/components/person-avatar";
import { confirmAction } from "@/components/app-dialogs";
import { MentionText } from "@/components/community/feed";
import { errorText } from "@/lib/errors";
import type { AnyDoc } from "@/lib/types";
import { intlLocale, t } from "@/i18n/translate";
import { useBlockedIds } from "@/lib/people";

const SHOWN = 100; // the latest messages; older ones are in the topic's threads, not the chat
const GROUP_MS = 5 * 60 * 1000; // one sender's lines within 5 minutes share a name and avatar

/** A topic's live chat: everyone signed in can read it; sendTopicMessage screens every line. */
export function TopicChat({ topicId, topicName }: { topicId: string; topicName: string }) {
  const { user } = useAuth();
  const blocked = useBlockedIds(); // chat lines by people I blocked are hidden
  const [messages, setMessages] = useState<AnyDoc[] | null>(null);
  const [pending, setPending] = useState<AnyDoc[]>([]);
  const [text, setText] = useState("");
  const sendingRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  useEffect(() => onSnapshot(
    query(collection(db, `topics/${topicId}/chat`), where("isDeleted", "==", false), orderBy("createdAt", "desc"), limit(SHOWN)),
    (snap) => setMessages(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as AnyDoc).reverse()),
    () => setMessages([]),
  ), [topicId]);

  // Stay at the newest line, unless the reader scrolled up to read older ones.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, pending]);

  const send = async () => {
    const line = text.trim();
    if (!user) return toast.error(t("eventForm.signIn"));
    if (!line || sendingRef.current) return;
    sendingRef.current = true;
    const temp = { id: `pending-${Date.now()}`, authorId: user.uid, authorName: user.displayName || t("community.you"), authorAvatar: user.photoURL, text: line, _pending: true };
    setPending((p) => [...p, temp]);
    setText("");
    atBottom.current = true;
    try {
      await httpsCallable(functions, "sendTopicMessage")({ topicId, text: line });
    } catch (e) {
      setText((t) => t || line);
      toast.error(errorText(e, t("sugram.sendFailed")));
    } finally {
      setPending((p) => p.filter((m) => m.id !== temp.id));
      sendingRef.current = false;
    }
  };

  const report = async (m: AnyDoc) => {
    if (!await confirmAction({ title: t("sugram.reportMessageTitle"), description: t("community.reportBody"), confirmLabel: t("eventInsights.report"), destructive: true })) return;
    try {
      await httpsCallable(functions, "reportContent")({ targetType: "Message", topicId, messageId: m.id, reason: "Inappropriate content" });
      toast.success(t("eventInsights.reported"));
    } catch (e) {
      toast.error(errorText(e, t("sugram.reportFailed")));
    }
  };

  const all = [...(messages || []), ...pending].filter((m) => !blocked.has(m.authorId));
  const ms = (m?: AnyDoc) => m?.createdAt?.toMillis?.() ?? Date.now();
  const time = (m: AnyDoc) => new Date(ms(m)).toLocaleTimeString(intlLocale(), { hour: "numeric", minute: "2-digit" });

  return (
    <div className="flex h-[calc(100dvh-20rem)] min-h-[420px] flex-col overflow-hidden rounded-2xl border border-border">
      <div ref={listRef} onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}
        className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4 sm:px-4" aria-live="polite">
        {messages === null && <p className="py-10 text-center text-sm text-muted-foreground">{t("sugram.chatLoading")}</p>}
        {messages?.length === 0 && pending.length === 0 && (
          <p className="py-10 text-center text-sm text-muted-foreground">{t("sugram.chatEmpty", { topic: topicName })}</p>
        )}
        {all.map((m, i) => {
          const prev = all[i - 1];
          const grouped = prev && prev.authorId === m.authorId && ms(m) - ms(prev) < GROUP_MS;
          const mine = m.authorId === user?.uid;
          return (
            <div key={m.id} className={`group flex gap-2.5 rounded-lg px-1.5 hover:bg-secondary/60 ${grouped ? "py-0.5" : "mt-2 pt-1.5 pb-0.5"} ${m._pending ? "opacity-60" : ""}`}>
              <div className="w-8 shrink-0">
                {!grouped && <PersonAvatar name={m.authorName} src={m.authorAvatar} size={32} />}
              </div>
              <div className="min-w-0 flex-1">
                {!grouped && (
                  <p className="flex items-baseline gap-2 text-sm">
                    {m.authorUsername ? (
                      <Link href={`/@${m.authorUsername}`} className="font-semibold hover:underline">{m.authorName}</Link>
                    ) : <span className="font-semibold">{m.authorName}</span>}
                    <span className="text-xs text-muted-foreground">{m._pending ? t("project.sending") : time(m)}</span>
                  </p>
                )}
                <p className="text-[15px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"><MentionText text={m.text} /></p>
              </div>
              {!mine && !m._pending && (
                <button type="button" onClick={() => report(m)} aria-label={t("sugram.reportMessage")}
                  className="self-start rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100">
                  <Flag className="size-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex items-center gap-2 border-t border-border p-3">
        <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder={t("sugram.messagePlaceholder", { topic: topicName })} aria-label={t("sugram.message")} className="flex-1" />
        <Button type="submit" size="icon" aria-label={t("sugram.send")} disabled={!text.trim()} className="size-11 shrink-0"><Send /></Button>
      </form>
      <p className="px-3 pb-2 text-center text-[11px] text-muted-foreground">{t("sugram.chatRules")}</p>
    </div>
  );
}
