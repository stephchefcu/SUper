"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { PageHeader } from "@/components/page-header";
import { CoverArt } from "@/components/event-card";
import { GAMES, type LeaderboardEntry } from "@/lib/games";
import { formatGameScore } from "@/lib/game-text";
import { t, tRich } from "@/i18n/translate";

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
      <PageHeader title={t("nav.games")} description={t("games.description")} />

      <div className="grid grid-cols-2 gap-x-4 gap-y-7 md:grid-cols-3">
        {GAMES.map((game) => {
          const rank = rankIn(game.id);
          return (
            <Link key={game.id} href={`/minigames/${game.id}`} className="group flex min-w-0 flex-col gap-2.5">
              <div className="relative aspect-[4/3] overflow-hidden rounded-2xl md:aspect-[16/9]">
                <CoverArt color={game.color} word={game.word} />
                {rank && <span className="absolute top-3 left-3 rounded-full bg-primary px-2.5 py-1 text-xs font-bold text-primary-foreground shadow-sm">#{rank}</span>}
              </div>
              <div className="px-0.5">
                <h2 className="font-bold transition-colors group-hover:text-primary">{game.name}</h2>
                <p className="hidden text-sm text-muted-foreground md:block">{t(`games.${game.id}.desc`)}</p>
                <p className="mt-1 flex items-baseline justify-between gap-2 text-sm text-muted-foreground">
                  {bests[game.id] ? (
                    tRich("games.yourBest", { score: formatGameScore(game.id, bests[game.id]), b: (chunks: React.ReactNode) => <b className="font-brand text-base tracking-tight text-foreground">{chunks}</b> })
                  ) : t("games.notPlayed")}
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
