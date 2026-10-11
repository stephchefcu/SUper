// The mini games, with the color and word their cards use (same muted palette as categories).
export const GAMES = [
  { id: "pixelsprint", name: "Pixel Sprint", category: "Endless runner", desc: "Jump blocks, dodge birds and collect coins through day and night.", color: "#1B6468", word: "RUN" },
  { id: "grid2048", name: "Grid 2048", category: "Logic", desc: "Slide and combine tiles to reach 2048.", color: "#34489E", word: "2048" },
  { id: "wordsprint", name: "WordSprint", category: "Word puzzle", desc: "Guess the daily word, or practice with endless random ones.", color: "#9A5A1A", word: "WORD" },
  { id: "brainmatch", name: "Brain Match", category: "Memory", desc: "Flip cards and find every pair in as few moves as you can.", color: "#5E3F8C", word: "PAIRS" },
  { id: "snake", name: "Retro Snake", category: "Reflexes", desc: "The arcade classic: eat, grow, don't bite your tail.", color: "#4F6420", word: "SNAKE" },
  { id: "reflextester", name: "Reflex Tester", category: "Reflexes", desc: "Click the moment the screen turns green.", color: "#1F6B52", word: "GO!" },
] as const;

export type GameId = (typeof GAMES)[number]["id"];

// Games scored by a time, where lower is better (Reflex Tester: average reaction in ms). The server
// keeps the lowest as the best and ranks fastest first (lowerIsBetter in functions GAME_LIMITS).
const LOWER_IS_BETTER = new Set(["reflextester"]);

/** Is `score` an improvement on `best`? A best of 0 means no score yet. */
export function isBetterScore(gameId: string, score: number, best: number): boolean {
  if (score <= 0) return false;
  if (best <= 0) return true;
  return LOWER_IS_BETTER.has(gameId) ? score < best : score > best;
}

// How a score reads to a student: "245 ms" for Reflex Tester, "12,400" for the rest.
export function formatGameScore(gameId: string, score: number): string {
  if (LOWER_IS_BETTER.has(gameId)) return `${score} ms`;
  return score.toLocaleString();
}

// The gap to a personal best, in the game's own terms ("12 ms slower", "340 short").
export function scoreGap(gameId: string, score: number, best: number): string {
  if (LOWER_IS_BETTER.has(gameId)) return `${score - best} ms slower than your best.`;
  return `${(best - score).toLocaleString()} short of your best.`;
}

// The week a moment falls in, as the date of its Monday in Tashkent (UTC+5, no daylight saving).
// Matches tashkentWeekKey in functions/src/index.ts: weekly boards reset at Monday 00:00 there.
export function tashkentWeekKey(ms = Date.now()): string {
  const local = new Date(ms + 5 * 60 * 60 * 1000);
  const sinceMonday = (local.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - sinceMonday)).toISOString().slice(0, 10);
}

// The date in Tashkent ("2026-10-10"), as the server's tashkentDay: the Daily Word changes at midnight there.
export function tashkentDayKey(ms = Date.now()): string {
  return new Date(ms + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// Milliseconds until the next midnight in Tashkent (when the next Daily Word comes out).
export function msUntilTashkentMidnight(ms = Date.now()): number {
  const day = 24 * 60 * 60 * 1000;
  const local = ms + 5 * 60 * 60 * 1000;
  return (Math.floor(local / day) + 1) * day - local;
}

// One row of /leaderboardCache/{gameId}.topPlayers (written by recordScore on the server).
export type LeaderboardEntry = { userId: string; username: string; avatarUrl?: string; score: number };
