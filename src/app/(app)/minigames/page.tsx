"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { PageHeader } from "@/components/page-header";
import { PersonAvatar } from "@/components/person-avatar";
import { GAMES, type GameId, type LeaderboardEntry } from "@/lib/games";

export default function GamesHubPage() {
  const { user } = useAuth();
  const bests: Record<string, number> = user?.userData?.gameScores || {};
  const [boards, setBoards] = useState<Record<string, LeaderboardEntry[]>>({});
  // The leaderboard shown beside the games: the first one you've played, or Pixel Sprint.
  const [boardGame, setBoardGame] = useState<GameId>(() => (GAMES.find((g) => bests[g.id])?.id || "pixelsprint") as GameId);

  useEffect(() => {
    Promise.all(GAMES.map((g) => getDoc(doc(db, "leaderboardCache", g.id)).then((s) => [g.id, (s.data()?.topPlayers || []) as LeaderboardEntry[]] as const).catch(() => [g.id, []] as const)))
      .then((rows) => setBoards(Object.fromEntries(rows)));
  }, []);

  const rankIn = (gameId: string) => {
    const i = (boards[gameId] || []).findIndex((r) => r.userId === user?.uid);
    return i >= 0 ? i + 1 : null;
  };
  const board = boards[boardGame];

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeader title="Games" description="Quick breaks between classes. Beat your best and climb each game's leaderboard." />

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-12">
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

        <aside className="min-w-0">
          <h2 className="mb-3 text-lg font-bold tracking-tight">Leaderboard</h2>
          <div role="group" aria-label="Game" className="-mx-1 mb-4 flex flex-wrap gap-1.5">
            {GAMES.map((g) => (
              <button key={g.id} type="button" aria-pressed={boardGame === g.id} onClick={() => setBoardGame(g.id)}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${boardGame === g.id ? "bg-foreground text-background" : "bg-secondary text-muted-foreground hover:text-foreground"}`}>
                {g.name}
              </button>
            ))}
          </div>
          {!board ? (
            <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-11 animate-pulse rounded-xl bg-secondary" />)}</div>
          ) : board.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nobody has played yet. The first score takes #1.</p>
          ) : (
            <ol className="space-y-0.5">
              {board.slice(0, 8).map((row, i) => {
                const me = row.userId === user?.uid;
                return (
                  <li key={row.userId} className={`flex items-center gap-3 rounded-xl px-2.5 py-2 ${me ? "bg-primary text-primary-foreground" : ""}`}>
                    <span className={`w-5 font-brand text-sm font-bold ${me ? "text-white/75" : "text-muted-foreground"}`}>{i + 1}</span>
                    <PersonAvatar name={row.username} src={row.avatarUrl} size={28} />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">{me ? "You" : `@${row.username}`}</span>
                    <span className="font-brand text-sm font-bold tracking-tight">{row.score.toLocaleString()}</span>
                  </li>
                );
              })}
            </ol>
          )}
        </aside>
      </div>
    </div>
  );
}
