"use client";

import { useState, useEffect } from "react";
import { useAuth } from "@/components/auth-provider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Bell, Check } from "lucide-react";
import { db } from "@/lib/firebase";
import { collection, query, where, orderBy, limit, onSnapshot, doc, updateDoc, writeBatch } from "firebase/firestore";
import { useRouter } from "next/navigation";

function formatTimeAgo(date: { toDate(): Date } | Date | string | number | null | undefined) {
  if (!date) return "Just now";
  const now = new Date();
  const past = typeof date === "object" && "toDate" in date ? date.toDate() : new Date(date);
  const diffInSeconds = Math.floor((now.getTime() - past.getTime()) / 1000);

  if (diffInSeconds < 60) return "Just now";
  if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)}m ago`;
  if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)}h ago`;
  return `${Math.floor(diffInSeconds / 86400)}d ago`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface NotificationDoc { id: string; [key: string]: any }

export function NotificationsDropdown() {
  const { user } = useAuth();
  const router = useRouter();
  const [notifications, setNotifications] = useState<NotificationDoc[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!user) return;

    // Limits to 50 for performance and cost as mandated by Canvas
    const q = query(
      collection(db, "notifications"),
      where("receiverId", "==", user.uid),
      orderBy("createdAt", "desc"),
      limit(50)
    );

    const unsub = onSnapshot(q, (snap) => {
      setNotifications(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });

    return () => unsub();
  }, [user]);

  const unreadCount = notifications.filter(n => !n.isRead).length;

  const markAsReadAndNavigate = async (notif: NotificationDoc) => {
    if (!notif.isRead) {
      await updateDoc(doc(db, "notifications", notif.id), { isRead: true });
    }
    setOpen(false);
    if (notif.linkUrl) {
      router.push(notif.linkUrl);
    }
  };

  const markAllAsRead = async () => {
    const unread = notifications.filter(n => !n.isRead);
    if (unread.length === 0) return;

    const batch = writeBatch(db);
    unread.forEach(n => {
      batch.update(doc(db, "notifications", n.id), { isRead: true });
    });
    await batch.commit();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" size="icon" aria-label="Notifications" className="relative text-muted-foreground hover:text-foreground">
          <Bell className="h-5 w-5" />
          {unreadCount > 0 && (
            <span className="absolute top-2 right-2 w-2 h-2 bg-primary rounded-full animate-pulse" />
          )}
        </Button>} />
      <PopoverContent className="mr-6 w-80 overflow-hidden p-0" align="end">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h4 className="font-bold tracking-tight">Notifications</h4>
          {unreadCount > 0 && (
             <Button variant="ghost" size="sm" onClick={markAllAsRead} className="h-8 text-xs text-muted-foreground hover:text-foreground">
               <Check className="w-3 h-3 mr-1" /> Mark all read
             </Button>
          )}
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          {notifications.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-semibold">You&apos;re all caught up</p>
              <p className="mt-1 text-xs text-muted-foreground">New activity on your posts, events and projects shows up here.</p>
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                onClick={() => markAsReadAndNavigate(n)}
                className="flex cursor-pointer gap-3 border-b border-border px-4 py-3 transition-colors last:border-b-0 hover:bg-muted"
              >
                <span className={`mt-1.5 size-2 shrink-0 rounded-full ${n.isRead ? "bg-border" : "bg-primary"}`} />
                <div>
                  <p className={`text-sm ${n.isRead ? "text-foreground/80" : "font-medium"}`}>{n.message}</p>
                  <p className={`mt-0.5 text-xs ${!n.isRead ? 'font-semibold text-primary' : 'text-muted-foreground'}`}>
                    {formatTimeAgo(n.createdAt)}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
