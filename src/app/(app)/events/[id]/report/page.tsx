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
import { EventRail } from "@/components/event-rail";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MultiImageUpload } from "@/components/image-upload";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";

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
    if (!text.trim()) return toast.error(t("eventReport.writeSomething"));
    setSaving(true);
    try {
      const res = await httpsCallable<object, { postId: string | null }>(functions, "saveEventReport")({
        eventId: id, text: text.trim(), media: photos.map((url) => ({ url, aspectRatio: "4:5" })),
      });
      toast.success(res.data.postId ? t("eventReport.savedWithPhotos") : t("eventReport.saved"));
      router.push(`/events/${id}`);
    } catch (err) {
      toast.error(errorText(err, t("eventReport.failed")));
    } finally {
      setSaving(false);
    }
  };

  if (state === "loading") return <PageMessage>{t("common.loading")}</PageMessage>;
  if (state === "missing") return <PageMessage>{t("eventReport.missing")}</PageMessage>;
  if (state === "notLeader") return <PageMessage>{t("eventReport.notLeader")}</PageMessage>;
  if (state === "notEnded") return <PageMessage>{t("eventReport.notEnded")}</PageMessage>;

  const editing = !!event.report;
  return (
    <div className="xl:grid xl:grid-cols-[12rem_minmax(0,1fr)] xl:gap-10">
      <aside className="hidden xl:block"><EventRail eventId={id} title={event.title} ended /></aside>
      {/* A form: centered in the space beside the event's menu */}
      <div className="mx-auto w-full min-w-0 max-w-2xl space-y-6">
      <BackLink href={`/events/${id}`} label={event.title} />
      <PageHeader
        title={editing ? t("eventReport.editTitle") : t("eventReport.title")}
        description={t("eventReport.intro")}
      />

      <section className="space-y-2">
        <label htmlFor="report-text" className="text-sm font-semibold">{t("eventReport.whatHappened")}</label>
        <Textarea id="report-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={5000}
          placeholder={t("eventReport.placeholder")} className="min-h-40 resize-y" />
        <p className="text-right text-xs text-muted-foreground tabular-nums">{text.length} / 5000</p>
      </section>

      <section className="space-y-2">
        <p className="text-sm font-semibold">{t("eventReport.photos")} <span className="font-normal text-muted-foreground">{t("eventReport.photosHint", { max: MAX_PHOTOS })}</span></p>
        <MultiImageUpload value={photos} onChange={setPhotos} max={MAX_PHOTOS} />
        {editing && event.report?.postId && photos.length === 0 && (
          <p className="text-xs text-muted-foreground">{t("eventReport.noPhotosHint")}</p>
        )}
      </section>

      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => router.push(`/events/${id}`)}>{t("common.cancel")}</Button>
        <Button onClick={save} disabled={saving} loading={saving}>{saving ? t("common.saving") : editing ? t("eventForm.save") : t("eventReport.share")}</Button>
      </div>
    </div>
    </div>
  );
}
