"use client";

import Link from "next/link";
import { Type, Grid3x3, Worm, Brain, Rabbit, Zap, Play, Trophy } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { PageHeader } from "@/components/page-header";

const GAMES = [
  { id: "wordsprint", name: "WordSprint", category: "Word puzzle", desc: "Guess the daily word, or practice with endless random ones.", icon: <Type /> },
  { id: "grid2048", name: "Grid 2048", category: "Logic", desc: "Slide and combine tiles to reach 2048.", icon: <Grid3x3 /> },
  { id: "snake", name: "Retro Snake", category: "Reflexes", desc: "The arcade classic: eat, grow, don't bite your tail.", icon: <Worm /> },
  { id: "brainmatch", name: "Brain Match", category: "Memory", desc: "Flip cards and find every pair in as few moves as you can.", icon: <Brain /> },
  { id: "pixelsprint", name: "Pixel Sprint", category: "Endless runner", desc: "Jump the obstacles and see how far you get.", icon: <Rabbit /> },
  { id: "reflextester", name: "Reflex Tester", category: "Reflexes", desc: "Click the moment the screen turns green.", icon: <Zap /> },
];

export default function MiniGamesHubPage() {
  const { user } = useAuth();
  const bests: Record<string, number> = user?.userData?.gameScores || {};

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeader title="Mini Games" description="Quick games for a break. Beat your best and climb each game's leaderboard." />

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {GAMES.map((game) => (
          <Link key={game.id} href={`/minigames/${game.id}`} className="group flex h-full flex-col rounded-2xl border border-border bg-card p-5 transition-colors hover:border-foreground/20 hover:shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary [&_svg]:size-6">{game.icon}</div>
              {bests[game.id] ? (
                <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Trophy className="size-4 text-primary" /> Best {bests[game.id].toLocaleString()}
                </span>
              ) : null}
            </div>
            <p className="mt-4 text-sm text-muted-foreground">{game.category}</p>
            <h2 className="text-lg font-bold transition-colors group-hover:text-primary">{game.name}</h2>
            <p className="mt-1 flex-1 text-sm text-muted-foreground">{game.desc}</p>
            <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
              <Play className="size-4" /> {bests[game.id] ? "Play again" : "Play"}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
