"use client";

import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Trophy, Play, Share2 } from "lucide-react";
import Link from "next/link";
import { useState, useEffect, useCallback } from "react";
import { SnakeGame, ReflexGame, BrainMatchGame, WordSprintGame, PixelSprintGame, Grid2048Game } from "@/components/minigames-engines";

import { useAuth } from "@/components/auth-provider";
import { db, functions } from "@/lib/firebase";
import { doc, getDoc, arrayUnion, setDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";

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
  const [leaderboard, setLeaderboard] = useState<any[]>([]);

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
      setSessionToken((res.data as any).sessionToken);
    } catch (e) {
      toast.error("Failed to start secure session.");
      setIsPlaying(false);
    }
  };

  const handleMockScore = () => {
    setScore(prev => prev + Math.floor(Math.random() * 500) + 100);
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
          <Button>Back to Arcade</Button>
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
    <div className="max-w-7xl mx-auto pb-24 h-[calc(100vh-6rem)] flex flex-col">
      {/* 1. Top Navigation Bar */}
      <div className="flex items-center justify-between mb-4 shrink-0">
        <Link href="/minigames">
          <Button variant="ghost" className="rounded-2xl font-bold">
            <ArrowLeft className="w-4 h-4 mr-2" /> Back to Arcade
          </Button>
        </Link>
        <h1 className="text-2xl font-black">{gameName}</h1>
        <Badge variant="secondary" className="px-4 py-1.5 rounded-2xl font-bold border-border bg-white text-foreground">
          Personal Best: {bestScore}
        </Badge>
      </div>

      <div className="flex flex-col lg:flex-row gap-6 flex-1 min-h-0">
        
        {/* 2. Main Content (The Game Canvas) */}
        <div className="flex-1 bg-white rounded-[2rem] border border-border overflow-hidden flex flex-col relative min-h-[400px]">
          <div className="flex-1 bg-secondary/20 flex flex-col items-center justify-center p-8 relative">
            
            {!isPlaying && !gameOver && (
              <div className="text-center z-10">
                <h2 className="text-3xl font-black mb-4">Ready to Play?</h2>
                <Button onClick={startGame} className="rounded-2xl h-14 px-12 text-lg font-bold bg-foreground text-background hover:bg-foreground/90 btn-spring">
                  <Play className="w-5 h-5 mr-2" /> Play Now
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
                      <div className="text-center w-full max-w-md bg-white p-8 rounded-3xl border border-border shadow-sm z-10 flex flex-col items-center">
                        <h3 className="text-xl font-bold text-muted-foreground mb-2">Engine Not Loaded</h3>
                        <p className="mb-8 font-medium">This game engine ({params.id}) is deferred to v2. Use mock score for testing.</p>
                        <p className="text-6xl font-black text-primary mb-8">{score}</p>
                        <div className="flex gap-4 w-full">
                          <Button onClick={handleMockScore} variant="outline" className="flex-1 h-14 rounded-2xl font-bold border-primary text-primary hover:bg-primary hover:text-white transition-colors">
                            + Mock Score
                          </Button>
                          <Button onClick={() => endGame(score)} className="flex-1 h-14 rounded-2xl font-bold bg-destructive text-destructive-foreground hover:bg-destructive/90 transition-colors">
                            End Game
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
              )}

            {gameOver && (
              <div className="text-center z-10 bg-white p-10 rounded-[3rem] border border-border shadow-xl">
                <div className="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-4">
                  <Trophy className="w-10 h-10 text-primary" />
                </div>
                <h2 className="text-4xl font-black mb-2">Game Over!</h2>
                <p className="text-xl font-bold text-muted-foreground mb-8">Final Score: <span className="text-foreground">{score}</span></p>
                
                {/* 4. Post-Game Action Bar */}
                <div className="flex flex-col sm:flex-row gap-3 justify-center">
                  <Button onClick={startGame} className="rounded-2xl h-14 px-8 text-lg font-bold bg-foreground text-background hover:bg-foreground/90 btn-spring">
                    Play Again
                  </Button>
                  <Button onClick={shareScore} variant="outline" className="rounded-2xl h-14 px-8 text-lg font-bold border-border bg-white btn-spring">
                    <Share2 className="w-5 h-5 mr-2" /> Share Score
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 3. Right Sidebar (Leaderboard Cache) */}
        <div className="w-full lg:w-80 shrink-0 bg-white border border-border rounded-[2rem] flex flex-col overflow-hidden">
          <div className="p-5 border-b border-border bg-secondary/30 flex items-center gap-2">
            <Trophy className="w-5 h-5 text-primary" />
            <h3 className="font-bold text-lg">Top Players</h3>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {leaderboard.length === 0 ? (
              <p className="p-4 text-center text-sm font-medium text-muted-foreground">No scores yet. Be the first!</p>
            ) : (
              <div className="space-y-1">
                {leaderboard.map((p, idx) => (
                  <div key={idx} className={`flex items-center gap-3 p-3 rounded-2xl ${p.userId === user?.uid ? 'bg-primary/5 border border-primary/20' : 'hover:bg-secondary'}`}>
                    <span className={`w-6 text-center font-black text-sm ${idx < 3 ? 'text-primary' : 'text-muted-foreground'}`}>{idx + 1}</span>
                    <div className="w-8 h-8 rounded-full bg-secondary overflow-hidden shrink-0">
                      {p.avatarUrl && <img src={p.avatarUrl} alt="" className="w-full h-full object-cover" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-sm truncate">{p.username}</p>
                    </div>
                    <span className="font-black">{p.score}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          {/* Current User Appended */}
          {user && !leaderboard.find(p => p.userId === user.uid) && bestScore > 0 && (
             <div className="p-4 border-t border-border bg-secondary/50">
                <div className="flex items-center gap-3">
                  <span className="w-6 text-center font-bold text-sm text-muted-foreground">-</span>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-sm truncate">You</p>
                  </div>
                  <span className="font-black text-primary">{bestScore}</span>
                </div>
             </div>
          )}
        </div>
      </div>
    </div>
  );
}
