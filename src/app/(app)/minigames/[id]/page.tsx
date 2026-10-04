"use client";

import { Button } from "@/components/ui/button";
import { BackLink, PageMessage } from "@/components/page-header";
import { toast } from "sonner";
import { Trophy, Play, Share2 } from "lucide-react";
import Link from "next/link";
import { use, useCallback, useEffect, useRef, useState } from "react";
import { SnakeGame, ReflexGame, BrainMatchGame, WordSprintGame, PixelSprintGame, Grid2048Game } from "@/components/minigames-engines";

import { useAuth } from "@/components/auth-provider";
import { db, functions } from "@/lib/firebase";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { StorageImage } from "@/components/storage-image";
import { errorText } from "@/lib/errors";

// One row of /leaderboardCache/{gameId}.topPlayers (written by recordScore on the server).
type LeaderboardEntry = { userId: string; username: string; avatarUrl?: string; score: number };

const GAMES: Record<string, { name: string; howTo: string }> = {
  wordsprint: { name: "WordSprint", howTo: "Guess the 5-letter word in 6 tries. The daily word counts for the leaderboard." },
  grid2048: { name: "Grid 2048", howTo: "Slide the tiles with the arrow keys or a swipe. Equal tiles merge." },
  snake: { name: "Retro Snake", howTo: "Eat to grow and score. Don't hit the walls or yourself." },
  brainmatch: { name: "Brain Match", howTo: "Flip two cards at a time and find all 8 pairs, fast and with few misses." },
  pixelsprint: { name: "Pixel Sprint", howTo: "Jump over the blocks with a tap, Space or ↑. It speeds up as you go." },
  reflextester: { name: "Reflex Tester", howTo: "Tap the moment the box turns green. Five rounds; your average counts." },
};

export default function SingleGamePage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const { user } = useAuth();
  const game = GAMES[params.id];

  const [round, setRound] = useState(0); // a new key per game, so each run starts fresh
  const [phase, setPhase] = useState<"ready" | "playing" | "over">("ready");
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(0);
  const [saving, setSaving] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[] | null>(null);

  // The server session for this run: requested when the run starts, awaited when it ends (a run can
  // end before the request comes back).
  const session = useRef<Promise<string | null> | null>(null);
  const best = useRef(0);
  best.current = bestScore;

  useEffect(() => {
    setBestScore(user?.userData?.gameScores?.[params.id] || 0);
  }, [user, params.id]);

  const loadLeaderboard = useCallback(async () => {
    const snap = await getDoc(doc(db, "leaderboardCache", params.id)).catch(() => null);
    setLeaderboard(snap?.exists() ? snap.data().topPlayers || [] : []);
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
    playing.current = false;
    restartLockUntil.current = Date.now() + 700;
    setScore(finalScore);
    setPhase("over");
    if (!user) return;
    // WordSprint's daily score was already recorded by the server.
    if (params.id === "wordsprint") {
      if (finalScore > best.current) setBestScore(finalScore);
      setTimeout(loadLeaderboard, 800);
      return;
    }
    // Only a new personal best changes anything on the server.
    if (finalScore <= best.current) return;
    setSaving("saving");
    const token = await session.current;
    if (!token) { setSaving("failed"); return; }
    try {
      const res = await httpsCallable<object, { best?: number }>(functions, "submitGameScore")({ gameId: params.id, score: finalScore, jwt: token });
      const stored = res.data.best ?? finalScore;
      setBestScore(stored);
      setSaving(stored > finalScore ? "idle" : "saved");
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
    navigator.clipboard.writeText(`I scored ${score.toLocaleString()} in ${game.name} on SUper. Can you beat it?`);
    toast.success("Copied. Paste it anywhere to challenge your friends.");
  };

  const myRank = leaderboard ? leaderboard.findIndex((p) => p.userId === user?.uid) : -1;
  const isNewBest = phase === "over" && saving === "saved";

  return (
    <div className="mx-auto flex max-w-6xl flex-col space-y-4">
      <BackLink href="/minigames" label="Mini Games" />
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <h1 className="text-3xl font-bold tracking-tight md:text-4xl">{game.name}</h1>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Trophy className="size-4 text-primary" /> Your best <span className="font-semibold text-foreground tabular-nums">{bestScore.toLocaleString()}</span>
          {myRank >= 0 && <span>· #{myRank + 1} on the leaderboard</span>}
        </p>
      </div>

      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <div className="relative flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card">
          <div className="relative flex flex-1 flex-col items-center justify-center p-5 md:p-8">
            {phase === "ready" && (
              <div className="max-w-sm text-center">
                <h2 className="text-2xl font-bold">Ready?</h2>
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
                <div className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Trophy className="size-7" />
                </div>
                <h2 className="text-2xl font-bold">{isNewBest ? "New best" : "Game over"}</h2>
                <p className="mt-1 text-4xl font-bold tracking-tight tabular-nums">{score.toLocaleString()}</p>
                <p className="mt-1 mb-6 min-h-5 text-sm text-muted-foreground">
                  {saving === "saving" ? "Saving your score…"
                    : saving === "saved" ? (myRank >= 0 ? `You're #${myRank + 1} on the leaderboard.` : "Saved to your profile.")
                    : saving === "failed" ? "This score wasn't saved."
                    : score < bestScore ? `${(bestScore - score).toLocaleString()} short of your best.` : ""}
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

        <aside className="flex w-full shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-card lg:w-80">
          <div className="flex items-center gap-2 border-b border-border px-4 py-3.5">
            <Trophy className="size-4 text-primary" />
            <h2 className="font-bold">Leaderboard</h2>
            <span className="ml-auto text-xs text-muted-foreground">Top 50</span>
          </div>
          <div className="max-h-[520px] flex-1 overflow-y-auto p-2">
            {leaderboard === null ? (
              <div className="space-y-2 p-2">{[0, 1, 2].map((i) => <div key={i} className="h-10 animate-pulse rounded-xl bg-secondary" />)}</div>
            ) : leaderboard.length === 0 ? (
              <p className="p-4 text-center text-sm text-muted-foreground">No scores yet. Be the first.</p>
            ) : (
              <ol className="space-y-0.5">
                {leaderboard.map((p, idx) => {
                  const me = p.userId === user?.uid;
                  return (
                    <li key={p.userId} className={`flex items-center gap-3 rounded-xl px-3 py-2 ${me ? "bg-primary/10" : ""}`}>
                      <span className={`w-6 text-center text-sm font-bold tabular-nums ${idx < 3 ? "text-primary" : "text-muted-foreground"}`}>{idx + 1}</span>
                      <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-xs font-semibold text-primary">
                        {p.avatarUrl ? <StorageImage src={p.avatarUrl} alt="" size={32} /> : (p.username || "?").charAt(0).toUpperCase()}
                      </div>
                      <Link href={`/@${p.username}`} className="min-w-0 flex-1 truncate text-sm font-semibold hover:underline">
                        {me ? "You" : `@${p.username}`}
                      </Link>
                      <span className="font-bold tabular-nums">{p.score.toLocaleString()}</span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
          {user && leaderboard && myRank < 0 && bestScore > 0 && (
            <div className="flex items-center gap-3 border-t border-border bg-muted/40 px-5 py-3 text-sm">
              <span className="flex-1 font-semibold">Your best</span>
              <span className="font-bold text-primary tabular-nums">{bestScore.toLocaleString()}</span>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
