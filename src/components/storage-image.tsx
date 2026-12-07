import Image from "next/image";
import { fullSizeGooglePhoto, isShownImage, optimizableImage } from "@/lib/images";

// Uploaded images (Firebase Storage, Google avatars) through Next.js image optimization: the server
// resizes them to the width actually displayed (`sizes`) and serves WebP/AVIF, cached, so a 40px
// avatar or a feed card doesn't download the full upload. The local Storage emulator is shown as-is.
// Images from anywhere else render nothing (see lib/images.ts).
export { isShownImage };

export function StorageImage({ src: original, alt, sizes, size, className = "", priority, onLoad, onError }: {
  src: string;
  alt: string;
  /** Rendered width hint for responsive images (fills the positioned parent). */
  sizes?: string;
  /** Fixed square size in px (avatars, logos): rendered at this size instead of filling the parent. */
  size?: number;
  className?: string;
  priority?: boolean;
  /** Only from client components (LogoImage uses them to keep a placeholder until the image is in). */
  onLoad?: () => void;
  onError?: () => void;
}) {
  if (!isShownImage(original)) return null;
  const src = fullSizeGooglePhoto(original);
  const unoptimized = !optimizableImage(src);
  if (size) {
    return <Image src={src} alt={alt} width={size} height={size} unoptimized={unoptimized} priority={priority} onLoad={onLoad} onError={onError} className={`size-full object-cover ${className}`} />;
  }
  return <Image src={src} alt={alt} fill sizes={sizes || "100vw"} unoptimized={unoptimized} priority={priority} onLoad={onLoad} onError={onError} className={`object-cover ${className}`} />;
}
