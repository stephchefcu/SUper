"use client";

import { Button } from "@/components/ui/button";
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
    <div className="space-y-8 max-w-6xl mx-auto">
      {/* 0. Profile Completion Banner */}
      {completionScore < 100 && (
        <div className="bg-primary/10 border border-primary/20 p-4 rounded-3xl flex flex-col md:flex-row items-center gap-4 justify-between mb-8">
          <div className="flex-1 w-full space-y-2">
            <div className="flex justify-between text-sm font-bold text-primary">
              <span>Profile Completion</span>
              <span>{completionScore}%</span>
            </div>
            <div className="w-full h-3 bg-primary/20 rounded-full overflow-hidden">
              <div className="h-full bg-primary transition-all duration-1000" style={{ width: `${completionScore}%` }} />
            </div>
            <p className="text-xs text-primary/80 font-medium">Complete your profile to unlock Collab Applications!</p>
          </div>
          <Link href="/profile">
            <Button variant="outline" className="rounded-2xl shrink-0 font-bold text-primary border-primary hover:bg-primary/10">
              Complete Profile
            </Button>
          </Link>
        </div>
      )}

      {/* 1. Personalized Greeting */}
      <div>
        <h1 className="text-4xl font-black tracking-tight">Welcome, {firstName}</h1>
        <p className="text-muted-foreground mt-1">Here&apos;s what&apos;s happening on campus today.</p>
      </div>

      {/* 2. Quick Links / Explore */}
      <section className="space-y-4">
        <h2 className="text-xl font-bold">Explore SUper</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <QuickLinkCard href="/projects" icon={<Folder className="w-8 h-8 mb-4 text-primary" />} title="SU Projects" desc="Discover and join student-led initiatives." />
          <QuickLinkCard href="/mindspark" icon={<Sparkles className="w-8 h-8 mb-4 text-primary" />} title="MindSpark AI" desc="Talk to your personal AI counselors." />
          <QuickLinkCard href="/minigames" icon={<Gamepad2 className="w-8 h-8 mb-4 text-primary" />} title="Mini Games" desc="Take a break and top the leaderboards." />
        </div>
      </section>

      {/* 3. Upcoming Events */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold">Don&apos;t miss out</h2>
          <Link href="/events">
            <Button variant="ghost" className="text-primary font-bold hover:text-primary/80 btn-spring">
              View All <ArrowRight className="ml-2 w-4 h-4" />
            </Button>
          </Link>
        </div>
        <div className="flex gap-4 overflow-x-auto pb-4 snap-x no-scrollbar">
          {loading ? (
            <div className="flex gap-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="min-w-[300px] h-48 bg-secondary/50 animate-pulse rounded-2xl border border-border" />
              ))}
            </div>
          ) : events.length === 0 ? (
            <div className="p-8 border border-border rounded-2xl w-full text-center">
              <Calendar className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
              <p className="font-bold">No upcoming events right now.</p>
            </div>
          ) : (
            <>
              {events.map((evt) => (
                <Link key={evt.id} href={`/events/${evt.id}`} className="min-w-[300px] max-w-[300px] snap-start bg-white border border-border p-5 rounded-2xl space-y-3 flex flex-col hover:border-primary transition-colors cursor-pointer group">
                  <div className="h-32 bg-secondary rounded-xl w-full mb-2 overflow-hidden">
                    {evt.coverImageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={evt.coverImageUrl} alt={evt.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-muted-foreground">No Cover</div>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <span className="text-xs font-bold text-primary uppercase tracking-wider">{evt.category || "Event"}</span>
                  </div>
                  <h3 className="font-bold text-lg leading-tight truncate">{evt.title}</h3>
                  <p className="text-sm text-muted-foreground truncate">{evt.time || "TBD"} • {evt.location || "TBA"}</p>
                </Link>
              ))}
              <div className="min-w-[200px] snap-start flex items-center justify-center p-4">
                <Link href="/events">
                  <Button variant="outline" className="rounded-2xl h-12 px-6 font-bold btn-spring">
                    View More Events
                  </Button>
                </Link>
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

function QuickLinkCard({ href, icon, title, desc }: { href: string; icon: React.ReactNode; title: string; desc: string }) {
  return (
    <Link href={href}>
      <div className="bg-white border border-border p-6 rounded-3xl hover:border-primary transition-colors btn-spring cursor-pointer group h-full">
        {icon}
        <h3 className="font-bold text-lg group-hover:text-primary transition-colors">{title}</h3>
        <p className="text-sm text-muted-foreground mt-1">{desc}</p>
      </div>
    </Link>
  );
}

