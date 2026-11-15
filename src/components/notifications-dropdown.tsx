"use client";

import { useState, useEffect } from "react";
import { useAuth } from "@/components/auth-provider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Bell, Check } from "lucide-react";
import { db } from "@/lib/firebase";
import { collection, query, where, orderBy, limit, onSnapshot, doc, updateDoc, writeBatch } from "firebase/firestore";
import { useRouter } from "next/navigation";
import { timeAgo } from "@/lib/time";
import { t } from "@/i18n/translate";
import { notificationText } from "@/lib/server-text";
import { TelegramBellLink } from "@/components/telegram-connect";
import { CountBadge, TOP_TAB_CLASS, TOP_TAB_OFF, TOP_TAB_ON } from "@/components/top-tab";

// How long ago, in the app's language ("3h", "Hozir", "2 д").
function formatTimeAgo(date: { toDate(): Date } | Date | string | number | null | undefined) {
  if (!date) return t("time.justNow");
  return timeAgo(typeof date === "object" && "toDate" in date ? date.toDate() : new Date(date));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
interface NotificationDoc { id: string; [key: string]: any }

export function NotificationsDropdown({ asTab = false }: { asTab?: boolean }) {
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
      <PopoverTrigger render={asTab ? (
        // Laptop top bar: a tab like Home and Events, with the unread count on the bell.
        <button type="button" aria-label={t("notifications.title")} className={`${TOP_TAB_CLASS} ${open ? TOP_TAB_ON : TOP_TAB_OFF}`}>
          <span className="relative flex">
            <Bell className="size-6" strokeWidth={2} />
            {unreadCount > 0 && <CountBadge count={unreadCount} />}
          </span>
          <span className="hidden xl:block">{t("notifications.title")}</span>
        </button>
      ) : (
        <Button variant="ghost" size="icon" aria-label={t("notifications.title")} className="relative text-muted-foreground hover:text-foreground">
          <Bell className="h-5 w-5" />
          {unreadCount > 0 && (
            <span className="absolute top-2 right-2 w-2 h-2 bg-primary rounded-full animate-pulse" />
          )}
        </Button>
      )} />
      <PopoverContent className="mr-6 w-80 overflow-hidden p-0" align="end">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h4 className="font-bold tracking-tight">{t("notifications.title")}</h4>
          {unreadCount > 0 && (
             <Button variant="ghost" size="sm" onClick={markAllAsRead} className="h-8 text-xs text-muted-foreground hover:text-foreground">
               <Check className="w-3 h-3 mr-1" /> {t("notifications.markAllRead")}
             </Button>
          )}
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          {notifications.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-semibold">{t("notifications.empty")}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("notifications.emptyHint")}</p>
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
                  <p className={`text-sm ${n.isRead ? "text-foreground/80" : "font-medium"}`}>{notificationText(n)}</p>
                  <p className={`mt-0.5 text-xs ${!n.isRead ? 'font-semibold text-primary' : 'text-muted-foreground'}`}>
                    {formatTimeAgo(n.createdAt)}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
        <button type="button" onClick={() => { setOpen(false); router.push("/notifications"); }}
          className="block w-full border-t border-border px-4 py-2.5 text-center text-sm font-semibold text-primary hover:bg-muted">
          {t("notificationsPage.seeAll")}
        </button>
        <TelegramBellLink />
      </PopoverContent>
    </Popover>
  );
}
