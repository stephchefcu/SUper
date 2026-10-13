"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AlertTriangle, Info, Wrench, X } from "lucide-react";
import { db } from "@/lib/firebase";
import { collection, query, getDocs, orderBy, where, limit, doc, updateDoc, Timestamp, arrayUnion } from "firebase/firestore";
import { useAuth } from "@/components/auth-provider";
import { t } from "@/i18n/translate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Announcement = { id: string; [key: string]: any };

// System Announcements Schema: one O(1) query per user on startup. Dismissals are stored in
// /users/{uid}/private/account.dismissedAnnouncements (max 50) so they sync across devices.
export function SystemAnnouncements() {
  const { user } = useAuth();
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);

  useEffect(() => {
    if (!user) return;

    const fetchAnnouncements = async () => {
      try {
        const now = Timestamp.now();
        const q = query(
          collection(db, "system_announcements"),
          where("activeUntil", ">", now),
          orderBy("activeUntil"),
          limit(5)
        );
        const snap = await getDocs(q);
        const dismissed: string[] = user.userData?.dismissedAnnouncements || [];

        setAnnouncements(snap.docs
          .map(d => ({ id: d.id, ...d.data() }) as Announcement)
          .filter(a => !a.activeFrom || a.activeFrom.toMillis() <= now.toMillis())
          .filter(a => !(a.isDismissible && dismissed.includes(a.id))));
      } catch (e) {
        console.error("Failed to fetch announcements:", e);
      }
    };

    fetchAnnouncements();
  }, [user]);

  const dismiss = async (id: string) => {
    if (!user) return;
    setAnnouncements(prev => prev.filter(a => a.id !== id));
    try {
      const dismissed: string[] = user.userData?.dismissedAnnouncements || [];
      // Keep the list bounded (rules allow at most 50 ids)
      const next = [...dismissed.filter(d => d !== id), id].slice(-50);
      await updateDoc(doc(db, `users/${user.uid}/private/account`), {
        dismissedAnnouncements: next.length < 50 ? arrayUnion(id) : next,
      });
    } catch (e) {
      console.error("Failed to save dismissal:", e);
    }
  };

  if (announcements.length === 0) return null;

  return (
    <div className="mx-auto flex w-full max-w-6xl shrink-0 flex-col gap-2 px-4 pt-4 md:px-8 md:pt-6">
      {announcements.map(a => {
        const isAlert = a.type === "Alert";
        const isMaintenance = a.type === "Maintenance";

        return (
          <div key={a.id} role={isAlert ? "alert" : "status"} className={`flex items-start gap-3 rounded-2xl border p-4 ${
            isAlert ? "border-destructive/25 bg-destructive/5" : "border-border bg-card"
          }`}>
            <div className={`mt-0.5 shrink-0 ${isAlert ? "text-destructive" : isMaintenance ? "text-warning" : "text-primary"}`}>
              {isAlert ? <AlertTriangle className="size-5" /> : isMaintenance ? <Wrench className="size-5" /> : <Info className="size-5" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{a.title}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{a.message}</p>
              {a.linkUrl && (
                <Link href={a.linkUrl} className="mt-1 inline-block text-sm font-semibold text-primary hover:underline">{t("common.learnMore")}</Link>
              )}
            </div>
            {a.isDismissible && (
              <Button onClick={() => dismiss(a.id)} variant="ghost" size="icon-sm" className="-mt-1 -mr-1 text-muted-foreground" aria-label={t("common.dismiss")}>
                <X />
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
