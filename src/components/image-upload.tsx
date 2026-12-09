"use client";

import { useEffect, useState, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ImageIcon, X, Loader2, Plus } from "lucide-react";
import { auth, getStorageClient } from "@/lib/firebase";
import { StorageImage } from "@/components/storage-image";
import { t } from "@/i18n/translate";

type Aspect = "1:1" | "4:5" | "16:9" | "auto";
const CSS_ASPECT: Record<Aspect, string> = { "1:1": "1/1", "4:5": "4/5", "16:9": "16/9", auto: "auto" };

// Compresses in the browser, then uploads under uploads/{uid}/ (Storage rules check the owner and
// re-check type and size, since client compression isn't trusted). Resolves to the download URL.
/** "receipts": a private folder (only the uploader can open it; see storage.rules). */
export type UploadFolder = "uploads" | "receipts";

export async function uploadImage(file: File, { maxSizeMB, maxDimension, folder = "uploads" }: { maxSizeMB: number; maxDimension: number; folder?: UploadFolder }, onProgress?: (percent: number) => void) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error(t("eventForm.signIn"));
  // Loaded on first upload, so pages with an upload button don't download the compressor up front.
  const { default: imageCompression } = await import("browser-image-compression");
  // Only JPEG, PNG and WebP are stored (the Storage rules enforce it; they're what the image safety
  // check reads): a GIF becomes a PNG (its first frame), anything else, such as an iPhone HEIC or an
  // AVIF, a JPEG.
  const keep = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
  const compressed = await imageCompression(file, {
    maxSizeMB: Math.min(maxSizeMB, 5), maxWidthOrHeight: maxDimension, useWebWorker: true,
    ...(keep ? {} : { fileType: file.type === "image/gif" ? "image/png" : "image/jpeg" }),
  });
  const fileName = `${Date.now()}_${compressed.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const [storage, { ref, uploadBytesResumable, getDownloadURL }] = await Promise.all([getStorageClient(), import("firebase/storage")]);
  const task = uploadBytesResumable(ref(storage, `${folder}/${uid}/${fileName}`), compressed);
  return new Promise<string>((resolve, reject) => {
    task.on("state_changed",
      (s) => onProgress?.((s.bytesTransferred / s.totalBytes) * 100),
      reject,
      () => getDownloadURL(task.snapshot.ref).then(resolve, reject));
  });
}

interface ImageUploadProps {
  value: string;
  onChange: (url: string) => void;
  aspectRatio?: Aspect;
  maxSizeMB?: number;
  folder?: UploadFolder;
}

export function ImageUpload({ value, onChange, aspectRatio = "auto", maxSizeMB = 5, folder = "uploads" }: ImageUploadProps) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setProgress(0);
    try {
      onChange(await uploadImage(file, { maxSizeMB, maxDimension: aspectRatio === "16:9" ? 1920 : 1080, folder }, setProgress));
    } catch (error) {
      console.error("Upload failed", error);
      toast.error(t("upload.failed"));
    } finally {
      setUploading(false);
    }
  };

  if (value) {
    return (
      <div className="group relative overflow-hidden rounded-2xl border border-border bg-secondary" style={{ aspectRatio: aspectRatio === "auto" ? "16/9" : CSS_ASPECT[aspectRatio] }}>
        <StorageImage src={value} alt={t("upload.uploaded")} sizes="(max-width: 768px) 100vw, 640px" />
        <Button type="button" variant="secondary" size="icon-sm" onClick={() => onChange("")} aria-label={t("upload.remove")} className="absolute top-2 right-2 bg-card/90 shadow-sm">
          <X />
        </Button>
      </div>
    );
  }

  return (
    <div className="w-full">
      <input type="file" accept="image/*" ref={fileInputRef} onChange={handleFileChange} className="hidden" />
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={uploading}
        className={`flex w-full flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-input text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60 ${aspectRatio === "16:9" ? "h-48" : "h-32"}`}
      >
        {uploading ? (
          <>
            <Loader2 className="size-6 animate-spin text-primary" />
            <span className="font-medium">{t("upload.uploading", { percent: Math.round(progress) })}</span>
          </>
        ) : (
          <>
            <ImageIcon className="size-6" />
            <span className="font-medium">{t("upload.upload")}</span>
            <span className="px-3 text-center text-xs">{t("upload.formats", { mb: maxSizeMB })}</span>
          </>
        )}
      </button>
    </div>
  );
}

// Up to `max` photos (Moments), shown as a row of tiles with an add tile; uploads run in parallel.
export function MultiImageUpload({ value, onChange, max = 4, maxSizeMB = 5 }: { value: string[]; onChange: (urls: string[]) => void; max?: number; maxSizeMB?: number }) {
  const [pending, setPending] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The photos as they are now, for uploads that finish after the list changed.
  const latest = useRef(value);
  useEffect(() => { latest.current = value; }, [value]);

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const room = max - value.length - pending;
    const files = Array.from(e.target.files || []).slice(0, Math.max(0, room));
    e.target.value = "";
    if (!files.length) return;
    if ((e.target.files?.length || 0) > files.length) toast.info(t("upload.max", { max }));
    // Uploads run in parallel; photos are added together, in the order they were picked.
    setPending((n) => n + files.length);
    const urls = await Promise.all(files.map(async (file) => {
      try {
        return await uploadImage(file, { maxSizeMB, maxDimension: 1440 });
      } catch (error) {
        console.error("Upload failed", error);
        toast.error(t("upload.fileFailed", { name: file.name }));
        return null;
      }
    }));
    setPending((n) => n - files.length);
    onChange([...latest.current, ...urls.filter((u): u is string => !!u)]);
  };

  const full = value.length + pending >= max;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-4 gap-2">
        {value.map((url, i) => (
          <div key={url} className="relative aspect-4/5 overflow-hidden rounded-xl bg-secondary">
            <StorageImage src={url} alt={t("upload.photo", { n: i + 1 })} sizes="120px" />
            <button type="button" onClick={() => onChange(value.filter((u) => u !== url))} aria-label={t("upload.removePhoto", { n: i + 1 })}
              className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-card/90 shadow-sm hover:bg-card">
              <X className="size-3.5" />
            </button>
          </div>
        ))}
        {Array.from({ length: pending }).map((_, i) => (
          <div key={`p${i}`} className="flex aspect-4/5 items-center justify-center rounded-xl bg-secondary">
            <Loader2 className="size-5 animate-spin text-primary" />
          </div>
        ))}
        {!full && (
          <button type="button" onClick={() => fileInputRef.current?.click()} aria-label={t("upload.addPhotos")}
            className="flex aspect-4/5 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-input text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <Plus className="size-5" />
            {t("upload.add")}
          </button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("upload.hint", { max })}</p>
      <input type="file" accept="image/*" multiple ref={fileInputRef} onChange={handleFiles} className="hidden" />
    </div>
  );
}
