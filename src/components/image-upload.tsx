"use client";

import { useState, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ImageIcon, X, Loader2 } from "lucide-react";
import imageCompression from "browser-image-compression";
import { auth, storage } from "@/lib/firebase";
import { ref, uploadBytesResumable, getDownloadURL } from "firebase/storage";

interface ImageUploadProps {
  value: string;
  onChange: (url: string) => void;
  aspectRatio?: "1:1" | "16:9" | "auto";
  maxSizeMB?: number;
}

export function ImageUpload({ value, onChange, aspectRatio = "auto", maxSizeMB = 5 }: ImageUploadProps) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setProgress(0);

    try {
      // 1. Client-Side Compression
      const options = {
        maxSizeMB: Math.min(maxSizeMB, 5), // Strict adherence to 5MB max
        maxWidthOrHeight: aspectRatio === "16:9" ? 1920 : 1024,
        useWebWorker: true,
      };
      
      const compressedFile = await imageCompression(file, options);
      
      // 2. Upload to Firebase Storage, under the uploader's uid so Storage rules can check ownership
      const uid = auth.currentUser?.uid;
      if (!uid) throw new Error("You must be logged in to upload.");
      const fileName = `${Date.now()}_${compressedFile.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const storageRef = ref(storage, `uploads/${uid}/${fileName}`);
      
      const uploadTask = uploadBytesResumable(storageRef, compressedFile);

      uploadTask.on(
        "state_changed",
        (snapshot) => {
          const p = (snapshot.bytesTransferred / snapshot.totalBytes) * 100;
          setProgress(p);
        },
        (error) => {
          console.error("Upload failed", error);
          toast.error("Upload failed. Please try again.");
          setUploading(false);
        },
        async () => {
          const downloadURL = await getDownloadURL(uploadTask.snapshot.ref);
          onChange(downloadURL);
          setUploading(false);
        }
      );
    } catch (error) {
      console.error("Compression/Upload error", error);
      toast.error("Error processing image.");
      setUploading(false);
    }
  };

  if (value) {
    return (
      <div className="relative group rounded-3xl overflow-hidden border border-border bg-secondary flex items-center justify-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={value} alt="Uploaded" className="w-full h-full object-cover" style={{ aspectRatio: aspectRatio === "16:9" ? "16/9" : aspectRatio === "1:1" ? "1/1" : "auto" }} />
        <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
          <Button type="button" variant="destructive" size="icon" className="rounded-2xl" onClick={() => onChange("")}>
            <X className="w-5 h-5" />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <input
        type="file"
        accept="image/*"
        ref={fileInputRef}
        onChange={handleFileChange}
        className="hidden"
      />
      <Button
        type="button"
        variant="outline"
        className={`w-full border-dashed border-2 rounded-3xl flex flex-col gap-2 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors ${aspectRatio === "16:9" ? "h-48" : "h-32"}`}
        onClick={() => fileInputRef.current?.click()}
        disabled={uploading}
      >
        {uploading ? (
          <>
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
            <span className="font-bold">Uploading {Math.round(progress)}%</span>
          </>
        ) : (
          <>
            <ImageIcon className="w-8 h-8" />
            <span className="font-bold">Click to upload image</span>
            <span className="text-xs">Max {maxSizeMB}MB</span>
          </>
        )}
      </Button>
    </div>
  );
}
