"use client";

import { useState, useEffect } from "react";
import { Compass, Target, GraduationCap, ArrowRight, Zap, MessageSquare } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/firebase";
import { collection, query, where, orderBy, onSnapshot } from "firebase/firestore";

// Mirrors the server's lazy daily reset (functions: spendSparks, Asia/Tashkent day).
const SPARKS_PER_DAY = 20;
const tashkentDay = (ms: number) => new Date(ms + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);

const AGENTS = [
  { id: "major", name: "MajorSpark", icon: <Compass />, desc: "Not sure what to study? Map your interests to majors and career paths." },
  { id: "activity", name: "ActivitySpark", icon: <Target />, desc: "Plan your extracurriculars: projects, clubs and events that fit your goals." },
  { id: "uni", name: "UniSpark", icon: <GraduationCap />, desc: "Build a balanced university list of reach, match and safety schools." },
];

export default function MindSparkHubPage() {
  const { user } = useAuth();
  const account = user?.userData || {};
  const resetToday = tashkentDay(account.lastTokenReset?.toMillis?.() ?? 0) === tashkentDay(Date.now());
  const sparks: number = resetToday ? (account.dailyAiTokens ?? SPARKS_PER_DAY) : SPARKS_PER_DAY;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [sessions, setSessions] = useState<any[]>([]);

  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, "mindspark_sessions"), where("userId", "==", user.uid), orderBy("updatedAt", "desc"));
    const unsub = onSnapshot(q, (snap) => {
      setSessions(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });
    return () => unsub();
  }, [user]);

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeader
        title="MindSpark"
        description="AI counselors that know your profile. Ask about majors, activities and universities."
        actions={
          <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-sm" title="Each message uses Sparks. They refill every day.">
            <Zap className="size-4 text-primary" />
            <span className="font-semibold">{sparks}</span>
            <span className="text-muted-foreground">Sparks left today</span>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        {AGENTS.map((agent) => (
          <Link key={agent.id} href={`/mindspark/chat?agent=${agent.id}`} className="group flex h-full flex-col rounded-2xl border border-border bg-card p-5 transition-colors hover:border-foreground/20 hover:shadow-sm">
            <div className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary [&_svg]:size-6">{agent.icon}</div>
            <h2 className="mt-4 text-lg font-bold transition-colors group-hover:text-primary">{agent.name}</h2>
            <p className="mt-1 flex-1 text-sm text-muted-foreground">{agent.desc}</p>
            <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
              Start a session <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
            </span>
          </Link>
        ))}
      </div>

      <section className="space-y-3">
        <h2 className="text-xl font-bold tracking-tight">Your sessions</h2>
        {sessions.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            Conversations you start are saved here.
          </p>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {sessions.map((session) => (
              <Link key={session.id} href={`/mindspark/chat?agent=${session.aiPersona}&session=${session.id}`} className="flex items-center gap-3 p-4 transition-colors hover:bg-muted/50">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                  <MessageSquare className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{session.sessionTitle}</p>
                  <p className="text-sm text-muted-foreground capitalize">
                    {session.aiPersona}Spark · {session.updatedAt?.toDate ? session.updatedAt.toDate().toLocaleDateString() : "Just now"}
                  </p>
                </div>
                <ArrowRight className="size-4 text-muted-foreground" />
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
