"use client";

import { Button } from "@/components/ui/button";
import { BackLink } from "@/components/page-header";
import { toast } from "sonner";
import { Trophy, Play, Share2 } from "lucide-react";
import Link from "next/link";
import { useState, useEffect } from "react";
import { SnakeGame, ReflexGame, BrainMatchGame, WordSprintGame, PixelSprintGame, Grid2048Game } from "@/components/minigames-engines";

import { useAuth } from "@/components/auth-provider";
import { db, functions } from "@/lib/firebase";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { StorageImage } from "@/components/storage-image";

// One row of /leaderboardCache/{gameId}.topPlayers (written by recordScore).
type LeaderboardEntry = { userId: string; username: string; avatarUrl?: string; score: number };

const GAMES_MAP: Record<string, string> = {
  wordsprint: "WordSprint",
  grid2048: "Grid 2048",
  snake: "Retro Snake",
  brainmatch: "Brain Match",
  pixelsprint: "Pixel Sprint",
  reflextester: "Reflex Tester"
};

export default function SingleGamePage({ params }: { params: { id: string } }) {
  const { user } = useAuth();
  const gameName = GAMES_MAP[params.id];
  
  const [isPlaying, setIsPlaying] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(0);
  
  // Anti-Cheat
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [startTime, setStartTime] = useState<number>(0);
  const [inputLog, setInputLog] = useState<{t: number, k: string}[]>([]);

  // Leaderboard Cache
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  useEffect(() => {
    if (user?.userData?.gameScores?.[params.id]) {
      setBestScore(user.userData.gameScores[params.id]);
    }
  }, [user, params.id]);

  useEffect(() => {
    // Fetch Leaderboard Cache
    const fetchLeaderboard = async () => {
      const ref = doc(db, "leaderboardCache", params.id);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        setLeaderboard(snap.data().topPlayers || []);
      }
    };
    fetchLeaderboard();
  }, [params.id]);

  useEffect(() => {
    if (!isPlaying) return;
    const handleInput = (e: Event) => {
      const key = e instanceof KeyboardEvent ? e.key : 'click';
      setInputLog(prev => [...prev, { t: Date.now() - startTime, k: key }]);
    };
    window.addEventListener('keydown', handleInput);
    window.addEventListener('mousedown', handleInput);
    return () => {
      window.removeEventListener('keydown', handleInput);
      window.removeEventListener('mousedown', handleInput);
    };
  }, [isPlaying, startTime]);

  const startGame = async () => {
    setIsPlaying(true);
    setGameOver(false);
    setScore(0);
    setInputLog([]);
    setStartTime(Date.now());
    // WordSprint runs its own server session (startGame / submitGuess) inside the game component.
    if (params.id === "wordsprint") return;

    // Anti-Cheat Init
    try {
      const startGameFn = httpsCallable(functions, 'startGame');
      const res = await startGameFn({ gameId: params.id });
      setSessionToken((res.data as { sessionToken: string }).sessionToken);
    } catch {
      toast.error("Failed to start secure session.");
      setIsPlaying(false);
    }
  };

  const endGame = async (finalScore?: number) => {
    setIsPlaying(false);
    setGameOver(true);
    const scoreToSubmit = finalScore !== undefined ? finalScore : score;
    setScore(scoreToSubmit);

    // WordSprint is scored on the server by submitGuess; only reflect the result here.
    if (params.id === "wordsprint") {
      if (user && scoreToSubmit > bestScore) setBestScore(scoreToSubmit);
      return;
    }
    
    if (!sessionToken) {
      toast.error("Anti-Cheat Engine: Missing session token. Score rejected.");
      return;
    }

    // Submit Score (Anti-Cheat verification happens on server)
    if (user && scoreToSubmit > bestScore) {
      setBestScore(scoreToSubmit);
      try {
        // Use Cloud Function for Leaderboard Write (Now including Anti-Cheat input log)
        const submitScore = httpsCallable(functions, 'submitGameScore');
        await submitScore({ gameId: params.id, score: scoreToSubmit, jwt: sessionToken, inputLog });

        // Optimistically update local leaderboard state
        const newPlayer = { userId: user.uid, username: user.username || "student", avatarUrl: user.userData?.avatarUrl || "", score: scoreToSubmit };
        setLeaderboard(prev => {
          let players = [...prev];
          players = players.filter(p => p.userId !== user.uid);
          players.push(newPlayer);
          players.sort((a, b) => b.score - a.score);
          return players.slice(0, 50);
        });
      } catch (e) {
        console.error(e);
      }
    }
  };

  if (!gameName) {
    return (
      <div className="max-w-4xl mx-auto space-y-6 pb-24 flex items-center justify-center flex-col pt-32">
        <h1 className="text-2xl font-bold">Game not found.</h1>
        <Link href="/minigames">
          <Button>Back to arcade</Button>
        </Link>
      </div>
    );
  }

  const shareScore = () => {
    const text = `I just scored ${score} in ${gameName} on SUper! Can you beat it?`;
    navigator.clipboard.writeText(text);
    toast.success("Score copied to clipboard!");
  };

  return (
    <div className="mx-auto flex max-w-6xl flex-col space-y-4">
      <BackLink href="/minigames" label="Mini Games" />
      <div className="flex items-end justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight md:text-4xl">{gameName}</h1>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Trophy className="size-4 text-primary" /> Your best <span className="font-semibold text-foreground">{bestScore.toLocaleString()}</span>
        </p>
      </div>

      <div className="flex flex-col gap-5 lg:flex-row">
        
        {/* 2. Main Content (The Game Canvas) */}
        <div className="relative flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card">
          <div className="relative flex flex-1 flex-col items-center justify-center p-6 md:p-8">
            
            {!isPlaying && !gameOver && (
              <div className="text-center z-10">
                <h2 className="mb-4 text-2xl font-bold">Ready?</h2>
                <Button size="lg" onClick={startGame} className="px-10">
                  <Play data-icon="inline-start" /> Play
                </Button>
              </div>
            )}

                          {isPlaying && (
                                  <div className="w-full z-10 flex flex-col items-center">
                    {params.id === 'snake' ? (
                      <SnakeGame onGameOver={(score) => { setScore(score); endGame(score); }} />
                    ) : params.id === 'reflextester' ? (
                      <ReflexGame onGameOver={(score) => { setScore(score); endGame(score); }} />
                    ) : params.id === 'wordsprint' ? (
                      <WordSprintGame onGameOver={(score) => { setScore(score); endGame(score); }} />
                    ) : params.id === 'brainmatch' ? (
                      <BrainMatchGame onGameOver={(score) => { setScore(score); endGame(score); }} />
                    ) : params.id === 'pixelsprint' ? (
                      <PixelSprintGame onGameOver={(score) => { setScore(score); endGame(score); }} />
                    ) : params.id === 'grid2048' ? (
                      <Grid2048Game onGameOver={(score) => { setScore(score); endGame(score); }} />
                    ) : (
                      <div className="text-center">
                        <p className="font-semibold">This game doesn&apos;t exist.</p>
                        <Link href="/minigames" className="mt-2 inline-block text-sm text-primary hover:underline">See all games</Link>
                      </div>
                    )}
                  </div>
              )}

            {gameOver && (
              <div className="z-10 text-center">
                <div className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Trophy className="size-7" />
                </div>
                <h2 className="text-2xl font-bold">Game over</h2>
                <p className="mt-1 mb-6 text-muted-foreground">You scored <span className="font-semibold text-foreground">{score.toLocaleString()}</span>{score > 0 && score >= bestScore ? " · a new best!" : ""}</p>
                
                {/* 4. Post-Game Action Bar */}
                <div className="flex flex-col sm:flex-row gap-3 justify-center">
                  <Button size="lg" onClick={startGame}>Play again</Button>
                  <Button size="lg" onClick={shareScore} variant="outline">
                    <Share2 data-icon="inline-start" /> Share score
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 3. Right Sidebar (Leaderboard Cache) */}
        <div className="flex w-full shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-card lg:w-80">
          <div className="flex items-center gap-2 border-b border-border px-4 py-3.5">
            <Trophy className="size-4 text-primary" />
            <h3 className="font-bold">Leaderboard</h3>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {leaderboard.length === 0 ? (
              <p className="p-4 text-center text-sm text-muted-foreground">No scores yet. Be the first!</p>
            ) : (
              <div className="space-y-1">
                {leaderboard.map((p, idx) => (
                  <div key={idx} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${p.userId === user?.uid ? "bg-primary/5" : ""}`}>
                    <span className={`w-6 text-center font-bold text-sm ${idx < 3 ? 'text-primary' : 'text-muted-foreground'}`}>{idx + 1}</span>
                    <div className="w-8 h-8 rounded-full bg-secondary overflow-hidden shrink-0">
                      {p.avatarUrl && <StorageImage src={p.avatarUrl} alt="" size={32} />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-sm truncate">{p.username}</p>
                    </div>
                    <span className="font-bold">{p.score}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          {/* Current User Appended */}
          {user && !leaderboard.find(p => p.userId === user.uid) && bestScore > 0 && (
             <div className="border-t border-border bg-muted/40 px-4 py-3">
                <div className="flex items-center gap-3">
                  <span className="w-6 text-center font-bold text-sm text-muted-foreground">-</span>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-sm truncate">You</p>
                  </div>
                  <span className="font-bold text-primary">{bestScore}</span>
                </div>
             </div>
          )}
        </div>
      </div>
    </div>
  );
}
