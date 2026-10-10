"use client";

import { Button } from "@/components/ui/button";
import { BackLink, PageMessage, TITLE_CLASS } from "@/components/page-header";
import { LeaderboardList } from "@/components/leaderboard-list";
import { toast } from "sonner";
import { Trophy, Play, Share2 } from "lucide-react";
import Link from "next/link";
import { use, useCallback, useEffect, useRef, useState } from "react";
import { SnakeGame, ReflexGame, BrainMatchGame, PixelSprintGame, Grid2048Game } from "@/components/minigames-engines";
import { WordSprintGame } from "@/components/wordsprint";

import { useAuth } from "@/components/auth-provider";
import { db, functions } from "@/lib/firebase";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { errorText } from "@/lib/errors";
import { formatGameScore, isBetterScore, scoreGap, tashkentWeekKey, type LeaderboardEntry } from "@/lib/games";
import { Segmented } from "@/components/segmented";


const GAMES: Record<string, { name: string; howTo: string }> = {
  wordsprint: { name: "WordSprint", howTo: "Guess the 5-letter word in 6 tries. The daily word counts for the leaderboard." },
  grid2048: { name: "Grid 2048", howTo: "Slide the tiles with the arrow keys or a swipe. Equal tiles merge." },
  snake: { name: "Retro Snake", howTo: "Eat to grow and score. Go through a wall to come out the other side; just don't bite your tail." },
  brainmatch: { name: "Brain Match", howTo: "Flip two cards at a time and find all 8 pairs, fast and with few misses." },
  pixelsprint: { name: "Pixel Sprint", howTo: "Tap, Space or ↑ to jump; tap again in the air to jump higher. Jump low birds, stay under high ones, grab coins. The world changes color as you go." },
  reflextester: { name: "Reflex Tester", howTo: "Tap the moment the box turns green. Five rounds; your average counts." },
};

export default function SingleGamePage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const { user } = useAuth();
  const game = GAMES[params.id];

  const [round, setRound] = useState(0); // a new key per game, so each run starts fresh
  // WordSprint has its own start screen (today's word or practice), so it opens straight into it.
  const [phase, setPhase] = useState<"ready" | "playing" | "over">(params.id === "wordsprint" ? "playing" : "ready");
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(0);
  const [saving, setSaving] = useState<"idle" | "saving" | "done" | "failed">("idle");
  // What the last run improved: the all-time best, this week's best, or neither.
  const [result, setResult] = useState<"none" | "allTime" | "week">("none");
  // Two boards: this week (the default; it starts empty every Monday in Tashkent) and all time.
  const [boards, setBoards] = useState<{ week: LeaderboardEntry[]; all: LeaderboardEntry[] } | null>(null);
  const [view, setView] = useState<"week" | "all">("week");

  // The server session for this run: requested when the run starts, awaited when it ends (a run can
  // end before the request comes back).
  const session = useRef<Promise<string | null> | null>(null);
  const best = useRef(0);
  best.current = bestScore;

  useEffect(() => {
    setBestScore(user?.userData?.gameScores?.[params.id] || 0);
  }, [user, params.id]);

  const loadLeaderboard = useCallback(async () => {
    const [allSnap, weekSnap] = await Promise.all([
      getDoc(doc(db, "leaderboardCache", params.id)).catch(() => null),
      getDoc(doc(db, "leaderboardCache", `${params.id}_week`)).catch(() => null),
    ]);
    const week = weekSnap?.data();
    setBoards({
      all: allSnap?.data()?.topPlayers || [],
      // Last week's board stays stored until the first score of this week replaces it.
      week: week?.week === tashkentWeekKey() ? week.topPlayers || [] : [],
    });
  }, [params.id]);
  useEffect(() => { loadLeaderboard(); }, [loadLeaderboard]);

  const playing = useRef(false);
  const restartLockUntil = useRef(0);
  const start = useCallback(() => {
    // One run at a time, and no instant restart from a key still being mashed when the last one ended.
    if (playing.current || Date.now() < restartLockUntil.current) return;
    playing.current = true;
    setRound((r) => r + 1);
    setPhase("playing");
    setScore(0);
    setSaving("idle");
    setResult("none");
    // WordSprint runs its own server session (startGame / submitGuess) inside the game.
    if (params.id === "wordsprint") return;
    session.current = httpsCallable<{ gameId: string }, { sessionToken: string }>(functions, "startGame")({ gameId: params.id })
      .then((res) => res.data.sessionToken)
      .catch((e) => {
        toast.error(errorText(e, "Couldn't start a scored game. This run won't count."));
        return null;
      });
  }, [params.id]);

  // Stable, so the running game never restarts its loop when this page re-renders.
  const handleGameOver = useCallback(async (finalScore: number) => {
    // WordSprint shows its own result (the word, the streak, sharing) and the server has already
    // recorded its daily score: only the header and the leaderboard catch up here.
    if (params.id === "wordsprint") {
      if (isBetterScore(params.id, finalScore, best.current)) setBestScore(finalScore);
      setTimeout(loadLeaderboard, 800);
      return;
    }
    playing.current = false;
    restartLockUntil.current = Date.now() + 700;
    setScore(finalScore);
    setPhase("over");
    if (!user) return;
    // Every run with a score is sent: it can top this week's board without beating the all-time best.
    if (finalScore <= 0) return;
    const previousBest = best.current;
    setSaving("saving");
    const token = await session.current;
    if (!token) { setSaving("failed"); return; }
    try {
      const res = await httpsCallable<object, { best?: number; weekBest?: number | null }>(functions, "submitGameScore")({ gameId: params.id, score: finalScore, jwt: token });
      const stored = res.data.best ?? finalScore;
      setBestScore(stored);
      setResult(stored === finalScore && isBetterScore(params.id, finalScore, previousBest) ? "allTime"
        : res.data.weekBest === finalScore ? "week" : "none");
      setSaving("done");
      await loadLeaderboard();
    } catch (e) {
      setSaving("failed");
      toast.error(errorText(e, "Your score couldn't be saved. Try again."));
    }
  }, [user, params.id, loadLeaderboard]);

  // Space or Enter starts a run from the ready and game-over screens. A focused button or field
  // handles those keys itself (the Play button has focus), so they're left alone here.
  useEffect(() => {
    if (phase === "playing") return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if ((e.key === "Enter" || e.code === "Space") && !e.repeat && !t?.closest("button, a, input, textarea, select")) {
        e.preventDefault();
        start();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, start]);

  if (!game) {
    return (
      <PageMessage>
        That game doesn&apos;t exist. <Link href="/minigames" className="font-semibold text-primary hover:underline">See all games</Link>
      </PageMessage>
    );
  }

  const shareScore = () => {
    navigator.clipboard.writeText(`I scored ${formatGameScore(params.id, score)} in ${game.name} on SUper. Can you beat it?`);
    toast.success("Copied. Paste it anywhere to challenge your friends.");
  };

  const leaderboard = boards ? boards[view] : null;
  const myRank = boards ? boards.all.findIndex((p) => p.userId === user?.uid) : -1;
  const myWeekRank = boards ? boards.week.findIndex((p) => p.userId === user?.uid) : -1;
  const weekBest = myWeekRank >= 0 && boards ? boards.week[myWeekRank].score : 0;
  const isNewBest = phase === "over" && result === "allTime";

  return (
    <div className="mx-auto flex max-w-6xl flex-col space-y-4">
      <BackLink href="/minigames" label="Games" />
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <h1 className={`text-[28px] leading-tight md:text-4xl ${TITLE_CLASS}`}>{game.name}</h1>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Trophy className="size-4 text-primary" />
          {bestScore > 0
            ? <>Your best <span className="font-brand font-bold text-foreground tabular-nums">{formatGameScore(params.id, bestScore)}</span></>
            : "Not played yet"}
          {weekBest > 0 && <span>· This week <span className="font-semibold text-foreground tabular-nums">{formatGameScore(params.id, weekBest)}</span>, #{myWeekRank + 1}</span>}
        </p>
      </div>

      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <div className="relative flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card">
          <div className="relative flex flex-1 flex-col items-center justify-center p-5 md:p-8">
            {phase === "ready" && (
              <div className="max-w-sm text-center">
                <h2 className="font-brand text-2xl font-bold tracking-tight">Ready?</h2>
                <p className="mt-2 mb-6 text-muted-foreground">{game.howTo}</p>
                <Button size="lg" onClick={start} className="px-10" autoFocus>
                  <Play data-icon="inline-start" /> Play
                </Button>
                <p className="mt-3 text-xs text-muted-foreground">or press Space</p>
              </div>
            )}

            {phase === "playing" && (
              <div key={round} className="flex w-full flex-col items-center">
                {params.id === "snake" ? <SnakeGame onGameOver={handleGameOver} />
                  : params.id === "reflextester" ? <ReflexGame onGameOver={handleGameOver} />
                  : params.id === "wordsprint" ? <WordSprintGame onGameOver={handleGameOver} />
                  : params.id === "brainmatch" ? <BrainMatchGame onGameOver={handleGameOver} />
                  : params.id === "pixelsprint" ? <PixelSprintGame onGameOver={handleGameOver} />
                  : <Grid2048Game onGameOver={handleGameOver} />}
              </div>
            )}

            {phase === "over" && (
              <div className="text-center">
                <div className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Trophy className="size-7" />
                </div>
                <h2 className="text-lg font-bold">{isNewBest ? "New best" : result === "week" ? "Best this week" : "Game over"}</h2>
                <p className={`mt-1 font-brand text-5xl font-bold tracking-tight tabular-nums ${result !== "none" ? "text-primary" : ""}`}>{formatGameScore(params.id, score)}</p>
                <p className="mt-1 mb-6 min-h-5 text-sm text-muted-foreground">
                  {saving === "saving" ? "Saving your score…"
                    : saving === "failed" ? "This score wasn't saved."
                    : result === "allTime" ? (myRank >= 0 ? `You're #${myRank + 1} of all time${myWeekRank >= 0 ? ` and #${myWeekRank + 1} this week` : ""}.` : "Saved to your profile.")
                    : result === "week" ? (myWeekRank >= 0 ? `You're #${myWeekRank + 1} this week.` : "Your best run this week.")
                    : bestScore > 0 && score !== bestScore && !isBetterScore(params.id, score, bestScore) ? scoreGap(params.id, score, bestScore) : ""}
                </p>
                <div className="flex flex-col justify-center gap-3 sm:flex-row">
                  <Button size="lg" onClick={start} autoFocus>Play again</Button>
                  <Button size="lg" onClick={shareScore} variant="outline">
                    <Share2 data-icon="inline-start" /> Share score
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        <aside className="w-full shrink-0 lg:w-80">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold tracking-tight">Leaderboard</h2>
            <Segmented value={view} onChange={setView} options={[{ value: "week", label: "This week" }, { value: "all", label: "All time" }]} />
          </div>
          <p className="-mt-1 mb-3 text-xs text-muted-foreground">
            {view === "week" ? "Best run since Monday. Starts over every Monday." : "Everyone's best ever. Top 50."}
          </p>
          <div className="max-h-[520px] overflow-y-auto">
            {leaderboard === null ? (
              <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="h-10 animate-pulse rounded-xl bg-secondary" />)}</div>
            ) : leaderboard.length === 0 ? (
              <p className="text-sm text-muted-foreground">{view === "week" ? "No scores this week yet. Play to take the top spot." : "No scores yet. Be the first."}</p>
            ) : (
              <LeaderboardList gameId={params.id} rows={leaderboard} me={user?.uid} />
            )}
          </div>
          {user && view === "all" && leaderboard && myRank < 0 && bestScore > 0 && (
            <div className="mt-3 flex items-center gap-3 rounded-xl bg-secondary px-3 py-2.5 text-sm">
              <span className="flex-1 font-semibold">Your best (not in the top 50 yet)</span>
              <span className="font-brand font-bold text-primary tabular-nums">{formatGameScore(params.id, bestScore)}</span>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
