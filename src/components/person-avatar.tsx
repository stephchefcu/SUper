import { isShownImage, StorageImage } from "@/components/storage-image";

// A person's photo, or their initials on one soft gray (the same for everyone, so no color stands out).
export function PersonAvatar({ name, src, size = 40, className = "" }: {
  name?: string | null;
  src?: string | null;
  size?: number;
  className?: string;
}) {
  // A photo SUper doesn't show (see StorageImage) falls back to the initials.
  const photo = isShownImage(src) ? src : null;
  const label = (name || "?").trim();
  const initials = label.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold ${photo ? "" : "bg-[#E8E8EC] text-[#4B5060]"} ${className}`}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)) }}
    >
      {photo ? <StorageImage src={photo} alt="" size={size} /> : initials}
    </span>
  );
}
