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
    if (!user) return toast.error("Sign in first.");
    setPosting(true);
    try {
      const res = await httpsCallable<object, { postId: string; quarantined: boolean }>(functions, "createPost")({
        postType: "SUgram", topicId: topic, title: title.trim(), content: content.trim(),
      });
      setTitle("");
      setContent("");
      onOpenChange(false);
      if (res.data.quarantined) toast.info("Your thread is waiting for a quick safety review. Only you can see it for now.");
      router.push(`/sugram/thread/${res.data.postId}`);
    } catch (e) {
      toast.error(errorText(e, "Couldn't start the thread. Try again."));
    } finally {
      setPosting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle className="text-lg font-bold">New thread</DialogTitle></DialogHeader>
        <div className="space-y-4 pt-1">
          <div className="space-y-2">
            <label htmlFor="thread-topic" className="text-sm font-semibold">Topic</label>
            <SearchSelect id="thread-topic" value={current?.name || ""} options={names} placeholder="Pick a topic"
              onChange={(name) => setTopic(topics?.find((t) => t.name === name)?.id || GENERAL_TOPIC)} />
          </div>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} aria-label="Title"
            placeholder="Title: ask a question or name the topic" />
          <Textarea value={content} onChange={(e) => setContent(e.target.value)} maxLength={10000}
            placeholder="More detail (optional)" className="min-h-[140px] resize-none" />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={post} loading={posting} disabled={posting || !title.trim()}>Post thread</Button>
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
      toast.success("Sent. You'll get a notification when an admin decides.");
      setName("");
      setDescription("");
      onOpenChange(false);
    } catch (e) {
      toast.error(errorText(e, "Couldn't send the request. Try again."));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle className="text-lg font-bold">Request a topic</DialogTitle></DialogHeader>
        <div className="space-y-4 pt-1">
          <p className="text-sm text-muted-foreground">Topics are for subjects many students talk about. An admin reviews each request.</p>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} aria-label="Topic name" placeholder="Name, e.g. IELTS" />
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300}
            placeholder="What would people talk about here?" className="min-h-[90px] resize-none" />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={send} loading={sending} disabled={sending || name.trim().length < 2}>Send request</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
