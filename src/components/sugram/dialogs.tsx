"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SearchSelect } from "@/components/search-select";
import { errorText } from "@/lib/errors";
import { GENERAL_TOPIC, type Topic } from "@/lib/topics";
import { t } from "@/i18n/translate";

/** Start a thread: a topic, a title, and (optionally) more detail. Opens the thread once it's up. */
export function NewThreadDialog({ open, onOpenChange, topics, topicId }: {
  open: boolean; onOpenChange: (open: boolean) => void; topics: Topic[] | null; topicId?: string;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const [topic, setTopic] = useState(topicId || GENERAL_TOPIC);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [posting, setPosting] = useState(false);
  useEffect(() => { if (open) setTopic(topicId || GENERAL_TOPIC); }, [open, topicId]);

  const names = (topics || []).map((t) => t.name);
  const current = topics?.find((t) => t.id === topic);

  const post = async () => {
    if (!user) return toast.error(t("eventForm.signIn"));
    setPosting(true);
    try {
      const res = await httpsCallable<object, { postId: string; quarantined: boolean }>(functions, "createPost")({
        postType: "SUgram", topicId: topic, title: title.trim(), content: content.trim(),
      });
      setTitle("");
      setContent("");
      onOpenChange(false);
      if (res.data.quarantined) toast.info(t("sugram.threadHeld"));
      router.push(`/sugram/thread/${res.data.postId}`);
    } catch (e) {
      toast.error(errorText(e, t("sugram.threadFailed")));
    } finally {
      setPosting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle className="text-lg font-bold">{t("sugram.newThread")}</DialogTitle></DialogHeader>
        <div className="space-y-4 pt-1">
          <div className="space-y-2">
            <label htmlFor="thread-topic" className="text-sm font-semibold">{t("sugram.topic")}</label>
            <SearchSelect id="thread-topic" value={current?.name || ""} options={names} placeholder={t("sugram.pickTopic")}
              onChange={(name) => setTopic(topics?.find((t) => t.name === name)?.id || GENERAL_TOPIC)} />
          </div>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} aria-label={t("eventForm.title")}
            placeholder={t("sugram.titlePlaceholder")} />
          <Textarea value={content} onChange={(e) => setContent(e.target.value)} maxLength={10000}
            placeholder={t("sugram.detailPlaceholder")} className="min-h-[140px] resize-none" />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
            <Button onClick={post} loading={posting} disabled={posting || !title.trim()}>{t("sugram.postThread")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Ask for a new topic; an admin approves or rejects it and the student gets a notification. */
export function RequestTopicDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [sending, setSending] = useState(false);

  const send = async () => {
    setSending(true);
    try {
      await httpsCallable(functions, "requestTopic")({ name: name.trim(), description: description.trim() });
      toast.success(t("sugram.requestSent"));
      setName("");
      setDescription("");
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, t("sugram.requestFailed")));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle className="text-lg font-bold">{t("sugram.requestTopic")}</DialogTitle></DialogHeader>
        <div className="space-y-4 pt-1">
          <p className="text-sm text-muted-foreground">{t("sugram.requestHint")}</p>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} aria-label={t("sugram.topicName")} placeholder={t("sugram.topicNamePlaceholder")} />
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300}
            placeholder={t("sugram.topicAboutPlaceholder")} className="min-h-[90px] resize-none" />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
            <Button onClick={send} loading={sending} disabled={sending || name.trim().length < 2}>{t("project.sendRequest")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
