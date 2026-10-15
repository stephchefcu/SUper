import Link from "next/link";
import { PersonAvatar } from "@/components/person-avatar";
import { type LeaderboardEntry } from "@/lib/games";
import { formatGameScore } from "@/lib/game-text";
import { t } from "@/i18n/translate";

// A game's top players: rank, avatar, handle and score; your own row in solid ruby.
export function LeaderboardList({ gameId, rows, me, limit }: { gameId: string; rows: LeaderboardEntry[]; me?: string; limit?: number }) {
  return (
    <ol className="space-y-0.5">
      {rows.slice(0, limit ?? rows.length).map((row, i) => {
        const mine = row.userId === me;
        return (
          <li key={row.userId} className={`flex items-center gap-3 rounded-xl px-2.5 py-2 ${mine ? "bg-primary text-primary-foreground" : ""}`}>
            <span className={`w-6 text-center font-brand text-sm font-bold tabular-nums ${mine ? "text-white/75" : i < 3 ? "text-primary" : "text-muted-foreground"}`}>{i + 1}</span>
            <PersonAvatar name={row.username} src={row.avatarUrl} size={28} />
            <Link href={`/@${row.username}`} className="min-w-0 flex-1 truncate text-sm font-semibold hover:underline">
              {mine ? t("community.you") : `@${row.username}`}
            </Link>
            <span className="font-brand text-sm font-bold tracking-tight tabular-nums">{formatGameScore(gameId, row.score)}</span>
          </li>
        );
      })}
    </ol>
  );
}
