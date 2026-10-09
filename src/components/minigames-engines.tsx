"use client";

import { useEffect, useState, useRef } from "react";
import { BookOpen, Brain, FlaskConical, Lightbulb, Music, Palette, Rocket, Trophy, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { functions } from "@/lib/firebase";
import { errorText } from "@/lib/errors";

type GameProps = { onGameOver: (score: number) => void };

// The latest onGameOver without restarting game loops when the parent re-renders.
function useLatest<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

// Phones have no arrow keys: a swipe on a board sends the matching arrow key, so every game keeps a
// single keyboard handler.
function pressKey(key: string, code = key) {
  window.dispatchEvent(new KeyboardEvent("keydown", { key, code }));
}

function useSwipeKeys() {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      start.current = { x: t.clientX, y: t.clientY };
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const from = start.current;
      start.current = null;
      if (!from) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - from.x;
      const dy = t.clientY - from.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return; // a tap, not a swipe
      pressKey(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "ArrowRight" : "ArrowLeft") : (dy > 0 ? "ArrowDown" : "ArrowUp"));
    },
  };
}

function ScoreLine({ label, value, extra }: { label: string; value: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-baseline gap-4 text-sm text-muted-foreground">
      <span>{label} <span className="text-lg font-bold text-foreground tabular-nums">{value}</span></span>
      {extra}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Retro Snake: 20x20, 100 points per food, a little faster as it grows. Turns are queued (two at
// most), so two quick presses can't reverse the snake into itself.
const SNAKE_SIZE = 20;
type Cell = { x: number; y: number };
const DIRS: Record<string, Cell> = {
  ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 }, ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
  w: { x: 0, y: -1 }, s: { x: 0, y: 1 }, a: { x: -1, y: 0 }, d: { x: 1, y: 0 },
};

function freeCell(snake: Cell[]): Cell {
  const taken = new Set(snake.map((c) => `${c.x},${c.y}`));
  const free: Cell[] = [];
  for (let x = 0; x < SNAKE_SIZE; x++) for (let y = 0; y < SNAKE_SIZE; y++) if (!taken.has(`${x},${y}`)) free.push({ x, y });
  return free[Math.floor(Math.random() * free.length)] || { x: 0, y: 0 };
}

export function SnakeGame({ onGameOver }: GameProps) {
  const swipe = useSwipeKeys();
  const over = useLatest(onGameOver);
  const start = [{ x: 10, y: 10 }, { x: 10, y: 11 }, { x: 10, y: 12 }];
  const [snake, setSnake] = useState<Cell[]>(start);
  const [food, setFood] = useState<Cell>(() => freeCell(start));
  const [score, setScore] = useState(0);
  const state = useRef({ snake: start, food, dir: { x: 0, y: -1 }, queue: [] as Cell[], score: 0, dead: false });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const d = DIRS[e.key] || DIRS[e.key.toLowerCase()];
      if (!d) return;
      e.preventDefault();
      const s = state.current;
      const last = s.queue[s.queue.length - 1] || s.dir;
      if ((d.x === -last.x && d.y === -last.y) || (d.x === last.x && d.y === last.y) || s.queue.length >= 2) return;
      s.queue.push(d);
    };
    window.addEventListener("keydown", onKey);

    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const s = state.current;
      if (s.dead) return;
      s.dir = s.queue.shift() || s.dir;
      // The edges wrap around: leaving one side comes back on the opposite one. Only your own tail ends the game.
      const wrap = (v: number) => (v + SNAKE_SIZE) % SNAKE_SIZE;
      const head = { x: wrap(s.snake[0].x + s.dir.x), y: wrap(s.snake[0].y + s.dir.y) };
      const eats = head.x === s.food.x && head.y === s.food.y;
      const body = eats ? s.snake : s.snake.slice(0, -1);
      if (body.some((c) => c.x === head.x && c.y === head.y)) {
        s.dead = true;
        over.current(s.score);
        return;
      }
      s.snake = [head, ...body];
      if (eats) {
        s.score += 100;
        s.food = freeCell(s.snake);
        setScore(s.score);
        setFood(s.food);
      }
      setSnake(s.snake);
      timer = setTimeout(tick, Math.max(75, 140 - s.snake.length * 2));
    };
    timer = setTimeout(tick, 400);
    return () => { clearTimeout(timer); window.removeEventListener("keydown", onKey); };
  }, [over]);

  return (
    <div className="flex w-full flex-col items-center">
      <ScoreLine label="Score" value={score} extra={<span>Length <span className="font-semibold text-foreground tabular-nums">{snake.length}</span></span>} />
      <div {...swipe} className="relative size-[300px] touch-none overflow-hidden rounded-2xl border border-border bg-secondary sm:size-[400px]">
        <div className="absolute rounded-full bg-foreground" style={{ width: "4%", height: "4%", left: `${food.x * 5 + 0.5}%`, top: `${food.y * 5 + 0.5}%` }} />
        {snake.map((seg, i) => (
          <div
            key={i}
            className={`absolute ${i === 0 ? "rounded-[5px] bg-primary" : "rounded-[3px] bg-primary/80"}`}
            style={{ width: "4.5%", height: "4.5%", left: `${seg.x * 5 + 0.25}%`, top: `${seg.y * 5 + 0.25}%` }}
          />
        ))}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">Arrow keys, WASD or swipe to turn. You can go through the walls.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Reflex Tester: best of 5 rounds. Tapping before green, or a reaction under 100 ms (a false start or
// a spoof), restarts that round. Score = the average reaction time in ms (lower is better). Measured on pointer down, not
// on release, so a tap counts the moment the finger lands.
const REFLEX_ROUNDS = 5;
const MIN_HUMAN_REACTION_MS = 100;

export function ReflexGame({ onGameOver }: GameProps) {
  const [state, setState] = useState<"waiting" | "ready" | "result" | "done">("waiting");
  const [times, setTimes] = useState<number[]>([]);
  const [message, setMessage] = useState("");
  const readyAt = useRef(0);
  const over = useLatest(onGameOver);

  useEffect(() => {
    if (state !== "waiting") return;
    const timer = setTimeout(() => {
      readyAt.current = performance.now();
      setState("ready");
    }, Math.random() * 3000 + 2000); // 2-5 s
    return () => clearTimeout(timer);
  }, [state, times.length]);

  const press = () => {
    if (state === "waiting") {
      setMessage("Too early. This round starts again.");
      setState("result");
      setTimeout(() => setState("waiting"), 1000);
      return;
    }
    if (state !== "ready") return;
    const ms = Math.round(performance.now() - readyAt.current);
    if (ms < MIN_HUMAN_REACTION_MS) {
      setMessage("False start. This round starts again.");
      setState("result");
      setTimeout(() => setState("waiting"), 1000);
      return;
    }
    const next = [...times, ms];
    setTimes(next);
    setMessage(`${ms} ms`);
    if (next.length >= REFLEX_ROUNDS) {
      const avg = Math.round(next.reduce((sum, t) => sum + t, 0) / next.length);
      setMessage(`Average ${avg} ms`);
      setState("done");
      over.current(avg);
    } else {
      setState("result");
      setTimeout(() => setState("waiting"), 1000);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" && e.key !== " ") return;
      e.preventDefault();
      if (!e.repeat) press();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const tone = state === "ready" ? "bg-success text-white" : state === "waiting" ? "bg-foreground text-background" : "bg-secondary text-foreground";
  return (
    <div className="flex w-full flex-col items-center">
      <ScoreLine label="Round" value={`${Math.min(times.length + 1, REFLEX_ROUNDS)} of ${REFLEX_ROUNDS}`} />
      <button
        type="button"
        onPointerDown={(e) => { e.preventDefault(); press(); }}
        className={`flex h-64 w-full max-w-sm touch-none items-center justify-center rounded-3xl p-4 text-center text-2xl font-bold transition-colors duration-75 select-none ${tone}`}
      >
        {state === "waiting" ? "Wait for green…" : state === "ready" ? "Tap now" : message}
      </button>
      <p className="mt-4 min-h-5 text-sm text-muted-foreground tabular-nums">
        {times.length > 0 ? times.map((t) => `${t} ms`).join("  ·  ") : "Tap the box (or press Space) the moment it turns green."}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Brain Match: 8 pairs. Score = 3000 minus time and misses (the server checks the bounds).
const CARD_FACES: { name: string; Icon: LucideIcon }[] = [
  { name: "Rocket", Icon: Rocket }, { name: "Palette", Icon: Palette }, { name: "Flask", Icon: FlaskConical },
  { name: "Book", Icon: BookOpen }, { name: "Music", Icon: Music }, { name: "Trophy", Icon: Trophy },
  { name: "Brain", Icon: Brain }, { name: "Light bulb", Icon: Lightbulb },
];

export function BrainMatchGame({ onGameOver }: GameProps) {
  const [cards, setCards] = useState<{ id: number; face: number; flipped: boolean; matched: boolean }[]>([]);
  const [flippedIds, setFlippedIds] = useState<number[]>([]);
  const [misses, setMisses] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const startTime = useRef(0);
  const over = useLatest(onGameOver);
  const finished = useRef(false);

  useEffect(() => {
    const deck = [...CARD_FACES.keys(), ...CARD_FACES.keys()].map((face, i) => ({ id: i, face, flipped: false, matched: false }));
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    setCards(deck);
    startTime.current = Date.now();
    const timer = setInterval(() => !finished.current && setSeconds(Math.floor((Date.now() - startTime.current) / 1000)), 250);
    return () => clearInterval(timer);
  }, []);

  const handleFlip = (id: number) => {
    if (flippedIds.length === 2) return;
    const card = cards.find((c) => c.id === id);
    if (!card || card.flipped || card.matched) return;
    const newFlipped = [...flippedIds, id];
    setFlippedIds(newFlipped);
    setCards((prev) => prev.map((c) => (c.id === id ? { ...c, flipped: true } : c)));
    if (newFlipped.length < 2) return;

    const [a, b] = newFlipped.map((x) => cards.find((c) => c.id === x)!);
    if (a.face === b.face) {
      setTimeout(() => {
        setCards((prev) => prev.map((c) => (c.id === a.id || c.id === b.id ? { ...c, matched: true, flipped: false } : c)));
        setFlippedIds([]);
      }, 350);
    } else {
      setTimeout(() => {
        setCards((prev) => prev.map((c) => (c.id === a.id || c.id === b.id ? { ...c, flipped: false } : c)));
        setFlippedIds([]);
        setMisses((m) => m + 1);
      }, 800);
    }
  };

  // All pairs found: report once (outside a state updater).
  useEffect(() => {
    if (finished.current || cards.length === 0 || !cards.every((c) => c.matched)) return;
    finished.current = true;
    const timeSec = (Date.now() - startTime.current) / 1000;
    over.current(Math.max(100, 3000 - Math.floor(timeSec * 10) - misses * 50));
  }, [cards, misses, over]);

  return (
    <div className="flex w-full flex-col items-center">
      <ScoreLine label="Misses" value={misses} extra={<span>Time <span className="font-semibold text-foreground tabular-nums">{seconds}s</span></span>} />
      <div className="grid w-full max-w-[320px] grid-cols-4 gap-2 sm:max-w-[380px]">
        {cards.map((c) => {
          const { Icon, name } = CARD_FACES[c.face];
          const shown = c.flipped || c.matched;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => handleFlip(c.id)}
              disabled={c.matched}
              aria-label={shown ? name : "Hidden card"}
              className={`flex aspect-square items-center justify-center rounded-xl border transition-all duration-200 ${
                c.matched ? "border-primary/20 bg-primary/5 text-primary/50"
                  : c.flipped ? "border-primary bg-background text-primary shadow-sm"
                  : "border-border bg-secondary hover:border-primary/40 hover:bg-primary/5 active:scale-95"}`}
            >
              {shown ? <Icon className="size-7 sm:size-8" /> : <span className="size-2 rounded-full bg-primary/30" />}
            </button>
          );
        })}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">Find all 8 pairs. Fewer misses and less time score more.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// WordSprint: the answer never reaches the browser. startGame / submitGuess run on the server, which
// returns only per-letter feedback (the practice word is revealed once that game is over).
type LetterResult = "correct" | "present" | "absent";
interface WordSprintView {
  sessionToken: string | null;
  mode: "daily" | "practice";
  guesses: { guess: string; feedback: LetterResult[] }[];
  finished: boolean;
  solved: boolean;
  score: number;
  word?: string;
}
const LETTER_STYLE: Record<LetterResult, string> = {
  correct: "bg-success text-white border-success",
  present: "bg-amber-500 text-white border-amber-500",
  absent: "bg-muted-foreground/60 text-white border-transparent",
};

export function WordSprintGame({ onGameOver }: GameProps) {
  const [game, setGame] = useState<WordSprintView | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  const start = async (mode: "daily" | "practice") => {
    setBusy(true);
    try {
      const res = await httpsCallable<object, WordSprintView>(functions, "startGame")({ gameId: "wordsprint", mode });
      setGame(res.data);
      setInput("");
    } catch (e) {
      toast.error(errorText(e, "Couldn't start WordSprint. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!game?.sessionToken || input.length !== 5 || busy) return;
    setBusy(true);
    try {
      const res = await httpsCallable<object, WordSprintView>(functions, "submitGuess")({ mode: game.mode, jwt: game.sessionToken, guess: input });
      setGame(res.data);
      setInput("");
      if (res.data.finished && res.data.mode === "daily") setTimeout(() => onGameOver(res.data.score), 1200);
    } catch (e) {
      toast.error(errorText(e, "Couldn't check that guess. Try again."));
    } finally {
      setBusy(false);
    }
  };

  if (!game) {
    return (
      <div className="flex flex-col items-center gap-4 text-center">
        <p className="text-xl font-bold">Guess the 5-letter word in 6 tries.</p>
        <div className="flex flex-wrap justify-center gap-3">
          <Button onClick={() => start("daily")} disabled={busy}>The daily word</Button>
          <Button onClick={() => start("practice")} disabled={busy} variant="outline">Endless practice</Button>
        </div>
        <p className="text-sm text-muted-foreground">The daily word is the same for everyone and counts for the leaderboard. One try a day.</p>
      </div>
    );
  }

  const rows = Array.from({ length: 6 }, (_, i) => game.guesses[i] || (i === game.guesses.length && !game.finished ? { guess: input, feedback: null } : null));
  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-4">
      <p className="text-sm font-semibold text-muted-foreground">{game.mode === "daily" ? "The daily word" : "Endless practice"}</p>
      <div className="grid gap-2">
        {rows.map((row, r) => (
          <div key={r} className="grid grid-cols-5 gap-2">
            {Array.from({ length: 5 }, (_, c) => {
              const letter = row?.guess?.[c] || "";
              const result = row?.feedback?.[c] as LetterResult | undefined;
              return (
                <div key={c} className={`flex size-12 items-center justify-center rounded-xl border-2 text-2xl font-bold uppercase sm:size-14 ${result ? LETTER_STYLE[result] : letter ? "border-foreground" : "border-border"}`}>
                  {letter}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {game.finished ? (
        <div className="space-y-3 text-center">
          <p className="text-lg font-bold">
            {game.solved ? (game.mode === "daily" ? `Solved. ${game.score} points.` : "Solved.") : "Out of guesses."}
            {game.word && !game.solved ? ` The word was ${game.word.toUpperCase()}.` : ""}
          </p>
          {game.mode === "daily" && <p className="text-sm text-muted-foreground">Come back tomorrow for a new daily word.</p>}
          <Button onClick={() => start("practice")} disabled={busy} variant="outline">
            {game.mode === "practice" ? "Next practice word" : "Play endless practice"}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex w-full gap-2">
          <input
            autoFocus
            value={input}
            onChange={(e) => setInput(e.target.value.toLowerCase().replace(/[^a-z]/g, "").slice(0, 5))}
            placeholder="Type a word"
            aria-label="Your guess"
            className="h-11 flex-1 rounded-xl border border-input bg-background px-4 text-lg font-bold tracking-widest uppercase outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <Button type="submit" disabled={busy || input.length !== 5} loading={busy}>Guess</Button>
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Pixel Sprint: an endless runner on a canvas at the display's frame rate. Real jump physics with a
// small input buffer and "coyote time" (a jump pressed just before landing, or just after running off
// an edge, still counts), plus one double jump in the air. Obstacles are blocks on the ground and
// birds at two heights: a low bird must be jumped over, a high one must NOT be jumped into. Coins add
// 10 points. Every 400 points the world changes color (day, sunset, dusk, night, dawn). Speed rises
// over time. Score = distance / 10 + coins: at most ~100 points a second at top speed (the server's
// limit for this game is 110).
const PS = {
  height: 260,
  groundGap: 40,          // from the bottom of the canvas to the ground line
  runnerX: 56,
  runnerSize: 28,
  gravity: 2400,          // px/s²
  jumpVelocity: 760,      // px/s
  doubleJumpVelocity: 620,
  startSpeed: 380,        // px/s
  maxSpeed: 900,
  acceleration: 14,       // px/s per second
  jumpBufferMs: 120,
  coyoteMs: 80,
  hitForgiveness: 5,      // px, so a pixel-perfect graze doesn't end the run
  coinPoints: 10,
  zoneEvery: 400,        // points between color changes
};

// The worlds the run passes through, in order (then it loops). The runner stays ruby throughout.
const PS_ZONES = [
  { name: "Day", skyTop: "#F4F5F7", skyBottom: "#F4F5F7", ground: "#DADDE3", block: "#16181D", bird: "#34489E", text: "#6B7280", coin: "#C98A12", stars: false },
  { name: "Sunset", skyTop: "#FCE3CF", skyBottom: "#F6B99A", ground: "#D98E6E", block: "#5A2A1C", bird: "#7A2E3A", text: "#7A4A36", coin: "#B7700A", stars: false },
  { name: "Dusk", skyTop: "#B7A4D9", skyBottom: "#E7B7C8", ground: "#8E7AB5", block: "#2E2147", bird: "#2E2147", text: "#4A3A66", coin: "#F2C14E", stars: false },
  { name: "Night", skyTop: "#0E1630", skyBottom: "#24305A", ground: "#3A4A7A", block: "#E7ECF7", bird: "#9FB4E8", text: "#B9C3DD", coin: "#F2C14E", stars: true },
  { name: "Dawn", skyTop: "#FBD3DB", skyBottom: "#FFF2D6", ground: "#E6B7A6", block: "#3A2430", bird: "#6E3B52", text: "#7A5060", coin: "#C98A12", stars: false },
];

type PSObstacle = { x: number; w: number; top: number; bottom: number; kind: "block" | "lowBird" | "highBird"; flap: number };

export function PixelSprintGame({ onGameOver }: GameProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const jumpPressedAt = useRef(-Infinity);
  const over = useLatest(onGameOver);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const wrap = wrapRef.current!;
    const ctx = canvas.getContext("2d")!;
    const css = getComputedStyle(document.documentElement);
    const runnerColor = css.getPropertyValue("--primary").trim() || "#9B111E";
    const H = PS.height;
    const GROUND = H - PS.groundGap;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let W = wrap.clientWidth;
    const resize = () => {
      W = wrap.clientWidth;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);

    const runner = { y: GROUND - PS.runnerSize, vy: 0, onGround: true, lastGroundAt: 0, squash: 0, airJumps: 0 };
    const obstacles: PSObstacle[] = [];
    const coins: { x: number; y: number; taken: boolean }[] = [];
    const popups: { x: number; y: number; born: number }[] = [];
    const pebbles = Array.from({ length: 40 }, () => ({ x: Math.random() * 1600, y: GROUND + 8 + Math.random() * 22, r: Math.random() < 0.3 ? 1.6 : 1 }));
    const stars = Array.from({ length: 50 }, () => ({ x: Math.random() * 1600, y: Math.random() * (GROUND - 40), r: Math.random() < 0.2 ? 1.4 : 0.8 }));
    let speed = PS.startSpeed;
    let distance = 0;
    let bonus = 0;
    let elapsed = 0;
    let nextGap = 0;
    let dead = false;
    let deadAt = 0;
    let raf = 0;
    let last = performance.now();
    let zone = 0;
    let zoneChangedAt = -Infinity;
    const score = () => Math.floor(distance / 10) + bonus;

    const spawn = () => {
      const roll = Math.random();
      // Birds join after the first few seconds, and never two in a row.
      const prev = obstacles[obstacles.length - 1];
      const birdsOk = elapsed > 6 && prev?.kind === "block";
      if (birdsOk && roll < 0.18) {
        // Low bird: at a standing runner's chest (the runner is 28 px tall), so it has to be jumped.
        obstacles.push({ x: W + 10, w: 30, top: GROUND - 40, bottom: GROUND - 16, kind: "lowBird", flap: Math.random() * 6 });
      } else if (birdsOk && roll < 0.32) {
        // High bird: 46+ px up, clear of a standing runner (28 px tall); any jump (up to ~120 px) runs into it.
        obstacles.push({ x: W + 10, w: 34, top: GROUND - 92, bottom: GROUND - 46, kind: "highBird", flap: Math.random() * 6 });
      } else {
        const w = roll > 0.85 ? 44 + Math.random() * 10 : 16 + Math.random() * 16;   // sometimes a wide block
        const h = roll > 0.6 && roll < 0.8 ? 46 + Math.random() * 10 : 24 + Math.random() * 16; // sometimes a tall one
        obstacles.push({ x: W + 10, w, top: GROUND - h, bottom: GROUND, kind: "block", flap: 0 });
      }
      // The gap grows with speed, so there's always room to land and jump again.
      nextGap = speed * (0.55 + Math.random() * 0.6) + 140;
      // Now and then a coin floats in the gap, at jump height.
      if (Math.random() < 0.35) coins.push({ x: W + 10 + nextGap / 2, y: GROUND - 70 - Math.random() * 40, taken: false });
    };

    const roundRect = (x: number, y: number, w: number, h: number, r: number) => {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fill();
    };

    const draw = (now: number) => {
      const Z = PS_ZONES[zone % PS_ZONES.length];
      // Sky.
      const sky = ctx.createLinearGradient(0, 0, 0, GROUND);
      sky.addColorStop(0, Z.skyTop);
      sky.addColorStop(1, Z.skyBottom);
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);
      if (Z.stars) {
        ctx.fillStyle = "rgba(255,255,255,0.75)";
        for (const s of stars) {
          if (s.x > W) continue;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Ground: a line and drifting pebbles.
      ctx.fillStyle = Z.ground;
      ctx.fillRect(0, GROUND, W, 2);
      for (const p of pebbles) {
        if (p.x > W) continue;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Coins.
      for (const c of coins) {
        if (c.taken) continue;
        ctx.fillStyle = Z.coin;
        ctx.beginPath();
        ctx.arc(c.x, c.y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.55)";
        ctx.beginPath();
        ctx.arc(c.x - 2, c.y - 2, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      // Obstacles: blocks, and birds with flapping wings.
      for (const o of obstacles) {
        if (o.kind === "block") {
          ctx.fillStyle = Z.block;
          roundRect(o.x, o.top, o.w, o.bottom - o.top, 4);
        } else {
          const cy = (o.top + o.bottom) / 2;
          const wing = Math.sin(now / 80 + o.flap) * 12;
          ctx.fillStyle = Z.bird;
          roundRect(o.x + 2, cy - 7, o.w - 4, 14, 7);           // body
          ctx.beginPath();                                        // beak, pointing at the runner
          ctx.moveTo(o.x + 2, cy - 3);
          ctx.lineTo(o.x - 6, cy);
          ctx.lineTo(o.x + 2, cy + 3);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();                                        // flapping wing
          ctx.moveTo(o.x + 8, cy - 3);
          ctx.lineTo(o.x + o.w / 2 + 2, cy - 6 - wing);
          ctx.lineTo(o.x + o.w - 6, cy - 3);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = "#fff";
          roundRect(o.x + 6, cy - 4, 4, 4, 2);                   // eye
        }
      }
      // Runner: squashes a little on landing, leans in the air.
      const s = PS.runnerSize;
      ctx.save();
      ctx.translate(PS.runnerX + s / 2, runner.y + s);
      ctx.rotate(runner.onGround ? 0 : Math.max(-0.25, Math.min(0.25, runner.vy / 3000)));
      ctx.scale(1 + runner.squash * 0.25, 1 - runner.squash * 0.25);
      ctx.fillStyle = dead && Math.floor((now - deadAt) / 90) % 2 === 0 ? Z.text : runnerColor;
      roundRect(-s / 2, -s, s, s, 7);
      ctx.fillStyle = "#fff";
      roundRect(s / 2 - 10, -s + 7, 5, 6, 2); // eye
      ctx.restore();
      // +10 over collected coins.
      ctx.font = "700 13px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      for (const p of popups) {
        const age = (now - p.born) / 600;
        if (age >= 1) continue;
        ctx.fillStyle = Z.coin;
        ctx.globalAlpha = 1 - age;
        ctx.fillText(`+${PS.coinPoints}`, p.x, p.y - age * 24);
        ctx.globalAlpha = 1;
      }
      // Score, and the zone name when it changes.
      ctx.fillStyle = Z.text;
      ctx.font = "600 15px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "right";
      ctx.fillText(String(score()).padStart(5, "0"), W - 14, 26);
      const sinceZone = now - zoneChangedAt;
      if (sinceZone < 1600) {
        ctx.globalAlpha = Math.min(1, (1600 - sinceZone) / 400);
        ctx.textAlign = "center";
        ctx.font = "700 20px ui-sans-serif, system-ui, sans-serif";
        ctx.fillText(Z.name, W / 2, 60);
        ctx.globalAlpha = 1;
      }
    };

    const frame = (now: number) => {
      const dt = Math.min(0.033, (now - last) / 1000); // a hidden tab or a slow frame never teleports
      last = now;
      if (!dead) {
        elapsed += dt;
        speed = Math.min(PS.maxSpeed, PS.startSpeed + elapsed * PS.acceleration);
        distance += speed * dt;

        const buffered = now - jumpPressedAt.current <= PS.jumpBufferMs;
        if (buffered) {
          if ((runner.onGround || now - runner.lastGroundAt <= PS.coyoteMs) && runner.vy >= 0) {
            runner.vy = -PS.jumpVelocity;
            runner.onGround = false;
            runner.airJumps = 0;
            jumpPressedAt.current = -Infinity;
          } else if (!runner.onGround && runner.airJumps < 1) {
            // One double jump per leap, a little weaker than the first.
            runner.vy = -PS.doubleJumpVelocity;
            runner.airJumps = 1;
            runner.squash = 0.6;
            jumpPressedAt.current = -Infinity;
          }
        }
        runner.vy += PS.gravity * dt;
        runner.y += runner.vy * dt;
        if (runner.y >= GROUND - PS.runnerSize) {
          if (!runner.onGround) runner.squash = 1;
          runner.y = GROUND - PS.runnerSize;
          runner.vy = 0;
          runner.onGround = true;
          runner.airJumps = 0;
          runner.lastGroundAt = now;
        }
        runner.squash = Math.max(0, runner.squash - dt * 8);

        for (const o of obstacles) o.x -= speed * dt;
        while (obstacles.length && obstacles[0].x + obstacles[0].w < -20) obstacles.shift();
        for (const c of coins) c.x -= speed * dt;
        while (coins.length && coins[0].x < -20) coins.shift();
        const lastObstacle = obstacles[obstacles.length - 1];
        if (!lastObstacle ? elapsed > 0.6 : W + 10 - (lastObstacle.x + lastObstacle.w) >= nextGap) spawn();
        for (const p of pebbles) { p.x -= speed * dt; if (p.x < -4) p.x += Math.max(W, 800) + 8; }
        for (const st of stars) { st.x -= speed * dt * 0.08; if (st.x < -4) st.x += Math.max(W, 800) + 8; }

        const f = PS.hitForgiveness;
        const top = runner.y, bottom = runner.y + PS.runnerSize;
        const left = PS.runnerX, right = PS.runnerX + PS.runnerSize;
        for (const c of coins) {
          if (!c.taken && c.x + 7 > left && c.x - 7 < right && c.y + 7 > top && c.y - 7 < bottom) {
            c.taken = true;
            bonus += PS.coinPoints;
            popups.push({ x: c.x, y: c.y - 10, born: now });
          }
        }
        while (popups.length && now - popups[0].born > 600) popups.shift();
        for (const o of obstacles) {
          if (left + f < o.x + o.w && right - f > o.x && bottom - f > o.top && top + f < o.bottom) {
            dead = true;
            deadAt = now;
            over.current(score());
            break;
          }
        }
        const nextZone = Math.floor(score() / PS.zoneEvery);
        if (nextZone !== zone) { zone = nextZone; zoneChangedAt = now; }
      }
      draw(now);
      if (!dead || now - deadAt < 600) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame((t) => { last = t; frame(t); });

    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.key === " " || e.key === "ArrowUp" || e.key.toLowerCase() === "w") {
        e.preventDefault();
        if (!e.repeat) jumpPressedAt.current = performance.now();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("keydown", onKey);
    };
  }, [over]);

  return (
    <div className="flex w-full max-w-2xl flex-col items-center">
      <div
        ref={wrapRef}
        onPointerDown={(e) => { e.preventDefault(); jumpPressedAt.current = performance.now(); }}
        className="w-full cursor-pointer touch-none overflow-hidden rounded-2xl border border-border select-none"
      >
        <canvas ref={canvasRef} className="block" aria-label="Pixel Sprint game" role="img" />
      </div>
      <p className="mt-4 text-center text-sm text-muted-foreground">
        Tap, click, Space or ↑ to jump, and again in the air for a double jump. Jump over low birds, run under high ones, grab coins.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Grid 2048: arrow keys or swipe. The game ends only when no move is possible (a full board can
// still merge).
function addRandomTile(currentGrid: number[]) {
  const emptySpots = currentGrid.map((val, i) => (val === 0 ? i : null)).filter((val) => val !== null) as number[];
  if (emptySpots.length === 0) return currentGrid;
  const spot = emptySpots[Math.floor(Math.random() * emptySpots.length)];
  const newGrid = [...currentGrid];
  newGrid[spot] = Math.random() < 0.9 ? 2 : 4;
  return newGrid;
}

function canMove(grid: number[]) {
  if (grid.includes(0)) return true;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const v = grid[r * 4 + c];
      if (c < 3 && grid[r * 4 + c + 1] === v) return true;
      if (r < 3 && grid[(r + 1) * 4 + c] === v) return true;
    }
  }
  return false;
}

export function Grid2048Game({ onGameOver }: GameProps) {
  const swipe = useSwipeKeys();
  const over = useLatest(onGameOver);
  const [grid, setGrid] = useState<number[]>(() => addRandomTile(addRandomTile(Array(16).fill(0))));
  const [score, setScore] = useState(0);
  const state = useRef({ grid, score, over: false });
  state.current.grid = grid;
  state.current.score = score;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      const s = state.current;
      if (s.over) return;
      let moved = false;
      let newGrid = [...s.grid];
      let newScore = s.score;

      const slide = (row: number[]) => {
        const arr = row.filter((val) => val);
        for (let i = 0; i < arr.length - 1; i++) {
          if (arr[i] === arr[i + 1]) {
            arr[i] *= 2;
            newScore += arr[i];
            arr.splice(i + 1, 1);
          }
        }
        while (arr.length < 4) arr.push(0);
        return arr;
      };
      const lines = {
        ArrowLeft: (i: number) => [i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 3],
        ArrowRight: (i: number) => [i * 4 + 3, i * 4 + 2, i * 4 + 1, i * 4],
        ArrowUp: (i: number) => [i, i + 4, i + 8, i + 12],
        ArrowDown: (i: number) => [i + 12, i + 8, i + 4, i],
      }[e.key as "ArrowLeft"];
      for (let i = 0; i < 4; i++) {
        const idx = lines(i);
        const row = idx.map((k) => newGrid[k]);
        const slid = slide(row);
        if (row.join(",") !== slid.join(",")) moved = true;
        idx.forEach((k, j) => { newGrid[k] = slid[j]; });
      }

      if (!moved) return;
      newGrid = addRandomTile(newGrid);
      s.grid = newGrid;
      s.score = newScore;
      setGrid(newGrid);
      setScore(newScore);
      if (!canMove(newGrid)) {
        s.over = true;
        setTimeout(() => over.current(newScore), 400);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [over]);

  const colors: Record<number, string> = {
    0: "bg-background/60",
    2: "bg-background text-foreground shadow-sm",
    4: "bg-primary/10 text-primary",
    8: "bg-primary/20 text-primary",
    16: "bg-primary/35 text-primary",
    32: "bg-primary/50 text-white",
    64: "bg-primary/65 text-white",
    128: "bg-primary/80 text-white",
    256: "bg-primary/90 text-white",
    512: "bg-primary text-white",
    1024: "bg-[#6b0020] text-white",
    2048: "bg-foreground text-background",
  };

  return (
    <div className="flex w-full flex-col items-center">
      <ScoreLine label="Score" value={score} extra={<span>Best tile <span className="font-semibold text-foreground tabular-nums">{Math.max(...grid)}</span></span>} />
      <div {...swipe} className="grid size-[300px] touch-none grid-cols-4 gap-2 rounded-2xl bg-secondary p-2 sm:size-[340px]">
        {grid.map((val, i) => (
          <div
            key={i}
            className={`flex items-center justify-center rounded-lg font-bold transition-colors duration-150 ${val >= 1024 ? "text-xl" : "text-2xl"} ${colors[val] || "bg-foreground text-background"}`}
          >
            {val > 0 ? val : ""}
          </div>
        ))}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">Arrow keys or swipe to merge tiles.</p>
    </div>
  );
}
