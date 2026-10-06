// The mini games, with the color and word their cards use (same muted palette as categories).
export const GAMES = [
  { id: "pixelsprint", name: "Pixel Sprint", category: "Endless runner", desc: "Jump the obstacles and see how far you get.", color: "#1B6468", word: "RUN" },
  { id: "grid2048", name: "Grid 2048", category: "Logic", desc: "Slide and combine tiles to reach 2048.", color: "#34489E", word: "2048" },
  { id: "wordsprint", name: "WordSprint", category: "Word puzzle", desc: "Guess the daily word, or practice with endless random ones.", color: "#9A5A1A", word: "WORD" },
  { id: "brainmatch", name: "Brain Match", category: "Memory", desc: "Flip cards and find every pair in as few moves as you can.", color: "#5E3F8C", word: "PAIRS" },
  { id: "snake", name: "Retro Snake", category: "Reflexes", desc: "The arcade classic: eat, grow, don't bite your tail.", color: "#4F6420", word: "SNAKE" },
  { id: "reflextester", name: "Reflex Tester", category: "Reflexes", desc: "Click the moment the screen turns green.", color: "#1F6B52", word: "GO!" },
] as const;

export type GameId = (typeof GAMES)[number]["id"];

// One row of /leaderboardCache/{gameId}.topPlayers (written by recordScore on the server).
export type LeaderboardEntry = { userId: string; username: string; avatarUrl?: string; score: number };
