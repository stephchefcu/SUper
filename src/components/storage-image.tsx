import Image from "next/image";

// Uploaded images (Firebase Storage, Google avatars) through Next.js image optimization: the server
// resizes them to the width actually displayed (`sizes`) and serves WebP/AVIF, cached, so a 40px
// avatar or a feed card doesn't download the full upload. Files on other hosts, and the local
// Storage emulator, are shown as-is.
const OPTIMIZED_HOSTS = ["firebasestorage.googleapis.com", "lh3.googleusercontent.com"];

function optimizable(src: string) {
  try {
    return OPTIMIZED_HOSTS.includes(new URL(src).hostname);
  } catch {
    return false;
  }
}

export function StorageImage({ src, alt, sizes, size, className = "", priority }: {
  src: string;
  alt: string;
  /** Rendered width hint for responsive images (fills the positioned parent). */
  sizes?: string;
  /** Fixed square size in px (avatars, logos): rendered at this size instead of filling the parent. */
  size?: number;
  className?: string;
  priority?: boolean;
}) {
  const unoptimized = !optimizable(src);
  if (size) {
    return <Image src={src} alt={alt} width={size} height={size} unoptimized={unoptimized} priority={priority} className={`size-full object-cover ${className}`} />;
  }
  return <Image src={src} alt={alt} fill sizes={sizes || "100vw"} unoptimized={unoptimized} priority={priority} className={`object-cover ${className}`} />;
}
