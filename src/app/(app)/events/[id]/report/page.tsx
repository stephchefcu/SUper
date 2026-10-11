"use client";

// Event report: the organizers' recap after an event (photos and a few lines). Optional and never
// locked; saving shows it on the event page and posts the photos to Community from the host project.
import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { BackLink, PageHeader, PageMessage } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MultiImageUpload } from "@/components/image-upload";
import { errorText } from "@/lib/errors";

const MAX_PHOTOS = 8;

export default function EventReportPage(props: { params: Promise<{ id: string }> }) {
  const { id } = use(props.params);
  const { user } = useAuth();
  const router = useRouter();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [event, setEvent] = useState<any>(null);
  const [state, setState] = useState<"loading" | "ready" | "notLeader" | "notEnded" | "missing">("loading");
  const [text, setText] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    (async () => {
      const snap = await getDoc(doc(db, "events", id));
      const e = snap.data();
      if (!e || e.approvalStatus !== "Approved" || e.status === "Cancelled") return setState("missing");
      const member = await getDoc(doc(db, `projects/${e.projectId}/members`, user.uid));
      if (member.data()?.role !== "Leader") return setState("notLeader");
      setEvent({ id: snap.id, ...e });
      setText(e.report?.text || "");
      setPhotos((e.report?.media || []).map((m: { url: string }) => m.url));
      setState((e.endDateTime?.toMillis?.() ?? Infinity) < Date.now() ? "ready" : "notEnded");
    })().catch((err) => { console.error(err); setState("missing"); });
  }, [id, user]);

  const save = async () => {
    if (!text.trim()) return toast.error("Write a few lines about how it went.");
    setSaving(true);
    try {
      const res = await httpsCallable<object, { postId: string | null }>(functions, "saveEventReport")({
        eventId: id, text: text.trim(), media: photos.map((url) => ({ url, aspectRatio: "4:5" })),
      });
      toast.success(res.data.postId ? "Report saved. The photos are in Community too." : "Report saved.");
      router.push(`/events/${id}`);
    } catch (err) {
      toast.error(errorText(err, "Couldn't save the report. Try again."));
    } finally {
      setSaving(false);
    }
  };

  if (state === "loading") return <PageMessage>Loading…</PageMessage>;
  if (state === "missing") return <PageMessage>This event doesn&apos;t exist, or didn&apos;t take place.</PageMessage>;
  if (state === "notLeader") return <PageMessage>Only the host project&apos;s Leaders can write this report.</PageMessage>;
  if (state === "notEnded") return <PageMessage>You can write the report once the event has ended.</PageMessage>;

  const editing = !!event.report;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <BackLink href={`/events/${id}`} label={event.title} />
      <PageHeader
        title={editing ? "Edit the event report" : "How did it go?"}
        description="Share photos and a few lines about the event. The report shows on the event page for everyone, and the photos are posted to Community from your project. You can edit it any time."
      />

      <section className="space-y-2">
        <label htmlFor="report-text" className="text-sm font-semibold">What happened</label>
        <Textarea id="report-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={5000}
          placeholder="Who came, what you did, highlights, what you'd do differently next time…" className="min-h-40 resize-y" />
        <p className="text-right text-xs text-muted-foreground tabular-nums">{text.length} / 5000</p>
      </section>

      <section className="space-y-2">
        <p className="text-sm font-semibold">Photos <span className="font-normal text-muted-foreground">(up to {MAX_PHOTOS}, optional)</span></p>
        <MultiImageUpload value={photos} onChange={setPhotos} max={MAX_PHOTOS} />
        {editing && event.report?.postId && photos.length === 0 && (
          <p className="text-xs text-muted-foreground">Without photos, the Community post is removed. The report stays on the event page.</p>
        )}
      </section>

      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => router.push(`/events/${id}`)}>Cancel</Button>
        <Button onClick={save} disabled={saving} loading={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Share the report"}</Button>
      </div>
    </div>
  );
}
