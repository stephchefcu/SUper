import { StorageImage } from "@/components/storage-image";
import { avatarColor } from "@/lib/category-style";

// A person's photo, or their initials on a muted color picked from their name.
export function PersonAvatar({ name, src, size = 40, className = "" }: {
  name?: string | null;
  src?: string | null;
  size?: number;
  className?: string;
}) {
  const label = (name || "?").trim();
  const initials = label.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold text-white ${className}`}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)), background: src ? undefined : avatarColor(label) }}
    >
      {src ? <StorageImage src={src} alt="" size={size} /> : initials}
    </span>
  );
}
