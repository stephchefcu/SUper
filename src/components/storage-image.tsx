import Image from "next/image";

// Uploaded images (Firebase Storage, Google avatars) through Next.js image optimization: the server
// resizes them to the width actually displayed (`sizes`) and serves WebP/AVIF, cached, so a 40px
// avatar or a feed card doesn't download the full upload. Files on other hosts, and the local
// Storage emulator, are shown as-is. Only this project's bucket and Google profile photos are
// optimized (the same patterns as images.remotePatterns in next.config.mjs).
const BUCKET = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;

function optimizable(src: string) {
  try {
    const { hostname, pathname } = new URL(src);
    if (hostname === "firebasestorage.googleapis.com") return !!BUCKET && pathname.startsWith(`/v0/b/${BUCKET}/o/`);
    if (hostname === "lh3.googleusercontent.com") return /^\/a-?\//.test(pathname);
    return false;
  } catch {
    return false;
  }
}

// Google sign-in photos come as 96px (".../photo=s96-c"), stretched and blurry at profile size.
// The same URL serves any size: ask for 512px and let the optimizer scale it down.
function fullSizeGooglePhoto(src: string) {
  try {
    if (new URL(src).hostname !== "lh3.googleusercontent.com") return src;
  } catch {
    return src;
  }
  return src.replace(/=s\d+(-c)?$/, "=s512-c");
}

export function StorageImage({ src: original, alt, sizes, size, className = "", priority }: {
  src: string;
  alt: string;
  /** Rendered width hint for responsive images (fills the positioned parent). */
  sizes?: string;
  /** Fixed square size in px (avatars, logos): rendered at this size instead of filling the parent. */
  size?: number;
  className?: string;
  priority?: boolean;
}) {
  const src = fullSizeGooglePhoto(original);
  const unoptimized = !optimizable(src);
  if (size) {
    return <Image src={src} alt={alt} width={size} height={size} unoptimized={unoptimized} priority={priority} className={`size-full object-cover ${className}`} />;
  }
  return <Image src={src} alt={alt} fill sizes={sizes || "100vw"} unoptimized={unoptimized} priority={priority} className={`object-cover ${className}`} />;
}
