"use client";

import { buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { EventCard } from "@/components/event-card";
import { Folder, Sparkles, Gamepad2, ArrowRight, Calendar } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { useState, useEffect } from "react";
import { collection, query, orderBy, limit, getDocs, where, Timestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";

export default function DashboardPage() {
  const { user } = useAuth();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchTopEvents() {
      try {
        // Next 5 approved events that haven't started (cancelled ones are skipped).
        const q = query(
          collection(db, "events"),
          where("approvalStatus", "==", "Approved"),
          where("startDateTime", ">=", Timestamp.now()),
          orderBy("startDateTime", "asc"),
          limit(8)
        );
        const snap = await getDocs(q);
        setEvents(snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .filter((e: any) => e.status !== "Cancelled").slice(0, 5));
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    fetchTopEvents();
  }, []);

  const firstName = user?.displayName?.split(" ")[0] || user?.username || "Guest";

  const userData = user?.userData || {};
  // Server-computed (Progressive Onboarding), the same value the 60% Collab gate checks.
  const completionScore: number = userData.profileCompletion ?? 0;

  return (
    <div className="mx-auto max-w-6xl space-y-10">
      <PageHeader title={`Welcome, ${firstName}`} description="Here's what's happening on SUper." />

      {completionScore < 100 && (
        <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-center">
          <div className="flex-1 space-y-2.5">
            <div className="flex items-baseline justify-between gap-4">
              <p className="font-semibold">Your profile is {completionScore}% complete</p>
              <span className="text-sm text-muted-foreground">{completionScore >= 60 ? "Collabs unlocked" : "60% unlocks Collabs"}</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
              <div className="h-full rounded-full bg-primary transition-all duration-700" style={{ width: `${completionScore}%` }} />
            </div>
          </div>
          <Link href="/profile" className={buttonVariants({ variant: "outline", className: "shrink-0" })}>
            Complete profile
          </Link>
        </div>
      )}

      <section className="space-y-4">
        <h2 className="text-xl font-bold tracking-tight">Explore</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <QuickLinkCard href="/projects" icon={<Folder />} title="SU Projects" desc="Discover and join student-led initiatives." />
          <QuickLinkCard href="/mindspark" icon={<Sparkles />} title="MindSpark AI" desc="Talk to your personal AI counselors." />
          <QuickLinkCard href="/minigames" icon={<Gamepad2 />} title="Mini Games" desc="Take a break and top the leaderboards." />
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold tracking-tight">Upcoming events</h2>
          <Link href="/events" className={buttonVariants({ variant: "ghost", size: "sm", className: "text-primary hover:text-primary" })}>
            View all <ArrowRight data-icon="inline-end" />
          </Link>
        </div>
        {loading ? (
          <div className="flex gap-4 overflow-hidden">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-64 w-72 shrink-0 animate-pulse rounded-2xl bg-secondary" />
            ))}
          </div>
        ) : events.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-10 text-center">
            <Calendar className="mx-auto mb-3 size-8 text-muted-foreground" />
            <p className="font-semibold">No upcoming events right now</p>
            <p className="mt-1 text-sm text-muted-foreground">New events from projects will show up here.</p>
          </div>
        ) : (
          <div className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 no-scrollbar md:mx-0 md:px-0">
            {events.map((evt) => <EventCard key={evt.id} event={evt} compact />)}
          </div>
        )}
      </section>
    </div>
  );
}

function QuickLinkCard({ href, icon, title, desc }: { href: string; icon: React.ReactNode; title: string; desc: string }) {
  return (
    <Link href={href} className="group flex h-full gap-4 rounded-2xl border border-border bg-card p-5 transition-colors hover:border-foreground/20 hover:shadow-sm">
      <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary [&_svg]:size-5">{icon}</div>
      <div>
        <h3 className="font-bold transition-colors group-hover:text-primary">{title}</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">{desc}</p>
      </div>
    </Link>
  );
}
