"use client";

import { Compass, Target, GraduationCap, ArrowRight, Zap } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { PageHeader } from "@/components/page-header";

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
  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeader
        title="MindSpark"
        description="AI counselors that know your profile. Each one keeps its own conversations."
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

    </div>
  );
}
