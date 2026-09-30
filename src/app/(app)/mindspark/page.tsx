"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sparkles, Compass, Target, GraduationCap, ArrowRight, Zap, MessageSquare } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { db } from "@/lib/firebase";
import { collection, query, where, orderBy, onSnapshot } from "firebase/firestore";

export default function MindSparkHubPage() {
  const { user } = useAuth();
  const tokens = user?.userData?.dailyAiTokens ?? 0;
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
    <div className="max-w-6xl mx-auto space-y-8 pb-12">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-foreground text-background p-8 rounded-[40px] relative overflow-hidden">
        {/* Decorative background elements */}
        <div className="absolute top-0 right-0 w-64 h-64 bg-primary/20 rounded-full blur-3xl -translate-y-1/2 translate-x-1/4" />
        
        <div className="relative z-10">
          <Badge variant="secondary" className="bg-primary/20 text-primary mb-3 font-bold border-0 flex items-center gap-1 w-fit">
            <Sparkles className="w-3 h-3" /> Premium AI Mentorship
          </Badge>
          <h1 className="text-4xl font-black tracking-tight mb-2">MindSpark</h1>
          <p className="text-muted-foreground max-w-xl font-medium">
            Your personal advisory board. Chat with specialized AI agents tailored to your profile to help you build the perfect Ivy-League extracurricular portfolio.
          </p>
        </div>
        
        <div className="relative z-10 bg-background/10 p-4 rounded-3xl backdrop-blur-sm border border-border/10 shrink-0 text-center min-w-[150px]">
          <Zap className="w-6 h-6 text-primary mx-auto mb-1" />
          <p className="text-2xl font-black">{tokens}</p>
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Tokens Left</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        
        {/* MajorSpark */}
        <div className="bg-white p-8 rounded-[32px] border border-border hover:border-primary transition-colors flex flex-col h-full group">
          <div className="w-16 h-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-6 group-hover:scale-110 transition-transform btn-spring">
            <Compass className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black mb-2">MajorSpark</h2>
          <p className="text-muted-foreground font-medium mb-6 flex-1">
            Not sure what to study? Answer a few questions about your interests and let AI map out potential majors and career paths.
          </p>
          <Link href="/mindspark/chat?agent=major">
            <Button className="w-full rounded-2xl h-12 font-bold bg-secondary text-foreground hover:bg-primary hover:text-primary-foreground btn-spring transition-colors">
              Start Session <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          </Link>
        </div>

        {/* ActivitySpark */}
        <div className="bg-white p-8 rounded-[32px] border border-border hover:border-primary transition-colors flex flex-col h-full group">
          <div className="w-16 h-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-6 group-hover:scale-110 transition-transform btn-spring">
            <Target className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black mb-2">ActivitySpark</h2>
          <p className="text-muted-foreground font-medium mb-6 flex-1">
            Optimize your extracurriculars. Get personalized recommendations for projects, clubs, and events based on your target major.
          </p>
          <Link href="/mindspark/chat?agent=activity">
            <Button className="w-full rounded-2xl h-12 font-bold bg-secondary text-foreground hover:bg-primary hover:text-primary-foreground btn-spring transition-colors">
              Start Session <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          </Link>
        </div>

        {/* UniSpark */}
        <div className="bg-white p-8 rounded-[32px] border border-border hover:border-primary transition-colors flex flex-col h-full group">
          <div className="w-16 h-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-6 group-hover:scale-110 transition-transform btn-spring">
            <GraduationCap className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black mb-2">UniSpark</h2>
          <p className="text-muted-foreground font-medium mb-6 flex-1">
            Build your college list. Analyze your current portfolio against historical data to find reach, match, and safety schools.
          </p>
          <Link href="/mindspark/chat?agent=uni">
            <Button className="w-full rounded-2xl h-12 font-bold bg-secondary text-foreground hover:bg-primary hover:text-primary-foreground btn-spring transition-colors">
              Start Session <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          </Link>
        </div>

      </div>

      {/* History Section */}
      <section className="bg-white p-8 rounded-[32px] border border-border mt-8">
        <h2 className="text-xl font-bold mb-4">Chat History</h2>
        <div className="space-y-3">
          {sessions.length === 0 && <p className="text-muted-foreground font-medium">No sessions yet.</p>}
          {sessions.map((session) => (
            <Link key={session.id} href={`/mindspark/chat?agent=${session.aiPersona}&session=${session.id}`}>
              <div className="flex items-center justify-between p-4 rounded-2xl border border-border hover:bg-secondary/50 transition-colors cursor-pointer mb-3">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-full bg-secondary flex items-center justify-center text-muted-foreground">
                    <MessageSquare className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="font-bold">{session.sessionTitle}</h4>
                    <p className="text-xs text-muted-foreground font-medium capitalize">{session.aiPersona}Spark • {session.updatedAt?.toDate ? session.updatedAt.toDate().toLocaleDateString() : 'Just now'}</p>
                  </div>
                </div>
                <Button variant="ghost" className="font-bold btn-spring">Resume</Button>
              </div>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
