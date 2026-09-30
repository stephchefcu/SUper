"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, Info, Wrench, X } from "lucide-react";
import { db } from "@/lib/firebase";
import { collection, query, getDocs, orderBy, where, limit, doc, updateDoc, Timestamp, arrayUnion } from "firebase/firestore";
import { useAuth } from "@/components/auth-provider";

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
    <div className="flex flex-col gap-2 p-6 md:p-8 pb-0 shrink-0">
      {announcements.map(a => {
        const isAlert = a.type === "Alert";
        const isMaintenance = a.type === "Maintenance";

        return (
          <div key={a.id} className={`p-4 rounded-2xl flex items-start gap-4 border shadow-sm ${
            isAlert ? 'bg-destructive/10 border-destructive/20 text-destructive' :
            isMaintenance ? 'bg-amber-500/10 border-amber-500/20 text-amber-700' :
            'bg-primary/10 border-primary/20 text-primary'
          }`}>
            <div className="shrink-0 mt-0.5">
              {isAlert ? <AlertTriangle className="w-5 h-5" /> : isMaintenance ? <Wrench className="w-5 h-5" /> : <Info className="w-5 h-5" />}
            </div>
            <div className="flex-1">
              <h4 className="font-bold">{a.title}</h4>
              <p className="font-medium text-sm mt-1">{a.message}</p>
              {a.linkUrl && (
                <Link href={a.linkUrl} className="text-sm font-bold underline mt-1 inline-block">Learn more</Link>
              )}
            </div>
            {a.isDismissible && (
              <button onClick={() => dismiss(a.id)} className="shrink-0 p-1 rounded-md hover:bg-black/5 transition-colors" title="Dismiss">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
