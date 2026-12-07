"use client";

// Event page perks: add to calendar, the event's photo album, and the certificate link.
// Server side: "Activity record and event albums" in functions/src/events.ts.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { Award, CalendarPlus, Download, ImagePlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { StorageImage } from "@/components/storage-image";
import { uploadImage } from "@/components/image-upload";
import { confirmAction } from "@/components/app-dialogs";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";
import { addEventPhoto, deleteEventPhoto, downloadIcs, googleCalendarUrl } from "@/lib/events";

// ---- Add to calendar ----

/** compact: just the icon (phones, next to Save and Share), with the words as its label. */
export function AddToCalendar({ event, className = "", compact = false }: {
  event: { id: string; title: string; startMs: number; endMs: number; place: string }; className?: string; compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const url = typeof window === "undefined" ? "" : `${window.location.origin}/events/${event.id}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={
        compact ? (
          <Button type="button" variant="outline" size="icon" className={`size-9 rounded-lg ${className}`} aria-label={t("eventPerks.addToCalendar")} title={t("eventPerks.addToCalendar")}>
            <CalendarPlus />
          </Button>
        ) : (
          <Button type="button" variant="outline" className={className}>
            <CalendarPlus data-icon="inline-start" /> {t("eventPerks.addToCalendar")}
          </Button>
        )
      } />
      <PopoverContent align="center" className="w-56 p-1">
        <a href={googleCalendarUrl({ ...event, url })} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:bg-muted">
          {t("eventPerks.googleCalendar")}
        </a>
        <button type="button" onClick={() => { downloadIcs({ ...event, url }); setOpen(false); }}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors hover:bg-muted">
          <Download className="size-4" /> {t("eventPerks.icsFile")}
        </button>
      </PopoverContent>
    </Popover>
  );
}

// ---- Certificate ----

/** For people who were checked in, and the organizers, once the event has ended. */
export function CertificateLink({ eventId }: { eventId: string }) {
  return (
    <Link href={`/events/${eventId}/certificate`} className={buttonVariants({ variant: "outline", className: "w-full" })}>
      <Award data-icon="inline-start" /> {t("eventPerks.certificate")}
    </Link>
  );
}

// ---- Photo album ----

interface Photo { id: string; url: string; uid: string; authorName: string }

/** The event's album: everyone signed in sees it; people who were checked in and the organizers add photos. */
export function EventAlbum({ eventId, canAdd, canModerate }: { eventId: string; canAdd: boolean; canModerate: boolean }) {
  const { user } = useAuth();
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Photo | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => onSnapshot(query(collection(db, "events", eventId, "photos"), orderBy("createdAt", "desc"), limit(60)),
    (snap) => setPhotos(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Photo)),
    () => setPhotos([])), [eventId]);

  const add = async (files: FileList | null) => {
    const list = [...(files || [])].slice(0, 5);
    if (!list.length) return;
    setBusy(true);
    let added = 0;
    for (const file of list) {
      try {
        const url = await uploadImage(file, { maxSizeMB: 5, maxDimension: 1600 });
        await addEventPhoto(eventId, url);
        added++;
      } catch (e) {
        toast.error(errorText(e, t("eventPerks.photoFailed")));
        break;
      }
    }
    setBusy(false);
    if (added) toast.success(t("eventPerks.photosAdded", { count: added }));
  };

  const remove = async (photo: Photo) => {
    if (!await confirmAction({ title: t("eventPerks.removePhotoTitle"), description: t("eventPerks.removePhotoBody"), confirmLabel: t("eventPerks.removePhoto"), cancelLabel: t("common.cancel"), destructive: true })) return;
    try {
      await deleteEventPhoto(eventId, photo.id);
      setOpen(null);
    } catch (e) {
      toast.error(errorText(e, t("eventPerks.photoFailed")));
    }
  };

  if (photos === null || (photos.length === 0 && !canAdd)) return null;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-lg font-bold tracking-tight">
          {t("eventPerks.album")} {photos.length > 0 && <span className="ml-1 font-sans text-base font-medium text-muted-foreground">{photos.length}</span>}
        </h2>
        {canAdd && (
          <>
            <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
            <Button size="sm" variant="secondary" loading={busy} onClick={() => input.current?.click()}>
              <ImagePlus data-icon="inline-start" /> {t("eventPerks.addPhotos")}
            </Button>
          </>
        )}
      </div>
      {photos.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("eventPerks.albumEmpty")}</p>
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {photos.map((p) => (
            <button key={p.id} type="button" onClick={() => setOpen(p)} aria-label={t("eventPerks.openPhoto", { name: p.authorName })}
              className="relative aspect-square overflow-hidden rounded-xl bg-secondary">
              <StorageImage src={p.url} alt="" sizes="(max-width: 640px) 33vw, 200px" />
            </button>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t("eventPerks.albumNote")}</p>
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="p-3 sm:max-w-2xl">
          <DialogTitle className="sr-only">{t("eventPerks.album")}</DialogTitle>
          {open && (
            <div className="space-y-3">
              <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-black">
                {/* eslint-disable-next-line @next/next/no-img-element -- full image, any aspect ratio */}
                <img src={open.url} alt="" className="absolute inset-0 m-auto max-h-full max-w-full object-contain" />
              </div>
              <div className="flex items-center justify-between gap-3 px-1">
                <p className="text-sm text-muted-foreground">{t("eventPerks.addedBy", { name: open.authorName })}</p>
                {(open.uid === user?.uid || canModerate) && (
                  <Button size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => remove(open)}>
                    <Trash2 data-icon="inline-start" /> {t("eventPerks.removePhoto")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
