"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { PageHeader } from "@/components/page-header";
import { GAMES, type LeaderboardEntry } from "@/lib/games";

export default function GamesHubPage() {
  const { user } = useAuth();
  const bests: Record<string, number> = user?.userData?.gameScores || {};
  // Each game's leaderboard lives on its own page; here they only give your rank for the card.
  const [boards, setBoards] = useState<Record<string, LeaderboardEntry[]>>({});

  useEffect(() => {
    Promise.all(GAMES.map((g) => getDoc(doc(db, "leaderboardCache", g.id)).then((s) => [g.id, (s.data()?.topPlayers || []) as LeaderboardEntry[]] as const).catch(() => [g.id, []] as const)))
      .then((rows) => setBoards(Object.fromEntries(rows)));
  }, []);

  const rankIn = (gameId: string) => {
    const i = (boards[gameId] || []).findIndex((r) => r.userId === user?.uid);
    return i >= 0 ? i + 1 : null;
  };

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeader title="Games" description="Quick breaks between classes. Beat your best and climb each game's leaderboard." />

      <div className="grid grid-cols-2 gap-x-4 gap-y-7 md:grid-cols-3">
        {GAMES.map((game) => {
          const rank = rankIn(game.id);
          return (
            <Link key={game.id} href={`/minigames/${game.id}`} className="group flex min-w-0 flex-col gap-2.5">
              <div className="@container relative isolate flex aspect-square items-start overflow-hidden rounded-2xl p-3 md:aspect-[4/3]" style={{ background: game.color }}>
                <span aria-hidden className="absolute -bottom-[0.2em] -left-[0.03em] -z-10 font-brand leading-none font-bold tracking-[-0.06em] whitespace-nowrap text-white/[0.18] transition-transform duration-500 select-none group-hover:scale-105"
                  style={{ fontSize: `${Math.min(44, 122 / Math.max(3, game.word.length))}cqw` }}>
                  {game.word}
                </span>
                {rank && <span className="rounded-full bg-primary px-2.5 py-1 text-xs font-bold text-primary-foreground shadow-sm">#{rank}</span>}
              </div>
              <div className="px-0.5">
                <h2 className="font-bold transition-colors group-hover:text-primary">{game.name}</h2>
                <p className="hidden text-sm text-muted-foreground md:block">{game.desc}</p>
                <p className="mt-1 flex items-baseline justify-between gap-2 text-sm text-muted-foreground">
                  {bests[game.id] ? (
                    <>Your best <b className="font-brand text-base tracking-tight text-foreground">{bests[game.id].toLocaleString()}</b></>
                  ) : "Not played yet"}
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
