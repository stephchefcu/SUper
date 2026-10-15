import { intlLocale, t } from "@/i18n/translate";
import { lowerIsBetter } from "./games";

// How a score reads to a student: "245 ms" for Reflex Tester, "12,400" for the rest.
export function formatGameScore(gameId: string, score: number): string {
  if (lowerIsBetter(gameId)) return t("games.ms", { ms: score });
  return score.toLocaleString(intlLocale());
}

// The gap to a personal best, in the game's own terms ("12 ms slower", "340 short").
export function scoreGap(gameId: string, score: number, best: number): string {
  if (lowerIsBetter(gameId)) return t("games.slower", { ms: score - best });
  return t("games.short", { points: (best - score).toLocaleString(intlLocale()) });
}
