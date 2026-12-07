import { createElement } from "react";
import { noteIcon } from "@/lib/notification-style";

// A notification's icon in a circle: ruby tint while unread, gray once read (the bell menu and the
// notifications page use the same one).
export function NotificationIcon({ type, isRead, small = false }: { type: string; isRead: boolean; small?: boolean }) {
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-full ${small ? "size-8" : "mt-0.5 size-10"} ${isRead ? "bg-secondary text-muted-foreground" : "bg-primary/10 text-primary"}`}>
      {/* The icon is one of a fixed set of lucide components, picked by type */}
      {createElement(noteIcon(type), { className: small ? "size-4" : "size-[18px]" })}
    </span>
  );
}
