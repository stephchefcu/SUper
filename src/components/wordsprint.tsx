"use client";

// WordSprint: guess the 5-letter word in 6 tries. The answer never reaches the browser: startGame /
// submitGuess run on the server, which accepts only real words and returns per-letter feedback (the
// word itself once the game is over). The Daily Word is the same for everyone, once a day, scored for
// the leaderboard and counted for the streak; Practice is endless and unscored.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { Delete, Share2 } from "lucide-react";
import { functions } from "@/lib/firebase";
import { errorText } from "@/lib/errors";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { msUntilTashkentMidnight, tashkentDayKey } from "@/lib/games";
import { intlLocale, t, tRich } from "@/i18n/translate";

type LetterResult = "correct" | "present" | "absent";
type Stats = { played: number; wins: number; streak: number; maxStreak: number; lastDay: string; lastWinDay: string };
interface WordSprintView {
  sessionToken: string | null;
  mode: "daily" | "practice";
  day: string;
  guesses: { guess: string; feedback: LetterResult[] }[];
  finished: boolean;
  solved: boolean;
  score: number;
  word?: string;
  stats?: Stats;
}

const LENGTH = 5;
const TRIES = 6;
const KEY_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const RANK: Record<LetterResult, number> = { absent: 1, present: 2, correct: 3 };
const TILE: Record<LetterResult, string> = {
  correct: "border-success bg-success text-white",
  present: "border-amber-500 bg-amber-500 text-white",
  absent: "border-transparent bg-muted-foreground/60 text-white",
};
const KEY: Record<LetterResult, string> = {
  correct: "bg-success text-white",
  present: "bg-amber-500 text-white",
  absent: "bg-muted-foreground/60 text-white",
};
const EMOJI: Record<LetterResult, string> = { correct: "🟩", present: "🟨", absent: "⬜" };

// "10 Oct" from "2026-10-10"
const shortDate = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(intlLocale(), { day: "numeric", month: "short", timeZone: "UTC" });

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export function WordSprintGame({ onGameOver }: { onGameOver: (score: number) => void }) {
  const { user, reloadUser } = useAuth();
  const [game, setGame] = useState<WordSprintView | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [revealRow, setRevealRow] = useState(-1); // the row that was just checked flips in
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const now = useNow(30_000);

  const today = tashkentDayKey(now);
  const yesterday = tashkentDayKey(now - 24 * 60 * 60 * 1000);
  const stats: Stats | undefined = game?.stats ?? user?.userData?.wordSprint;
  // A streak only counts while it's alive: solved today or yesterday.
  const streak = stats && (stats.lastWinDay === today || stats.lastWinDay === yesterday) ? stats.streak : 0;
  const doneToday = stats?.lastDay === today;

  const say = useCallback((text: string, wobble = false) => {
    setNote(text);
    if (wobble) setShake((s) => s + 1);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 2200);
  }, []);

  const start = async (mode: "daily" | "practice") => {
    setBusy(true);
    try {
      const res = await httpsCallable<object, WordSprintView>(functions, "startGame")({ gameId: "wordsprint", mode });
      setGame(res.data);
      setInput("");
      setRevealRow(-1);
      setNote(null);
    } catch (e) {
      toast.error(errorText(e, t("wordsprint.startFailed")));
    } finally {
      setBusy(false);
    }
  };

  const submit = useCallback(async () => {
    if (!game?.sessionToken || busy) return;
    if (input.length !== LENGTH) return say(t("wordsprint.notEnough"), true);
    setBusy(true);
    try {
      const res = await httpsCallable<object, WordSprintView>(functions, "submitGuess")({ mode: game.mode, jwt: game.sessionToken, guess: input });
      setGame(res.data);
      setRevealRow(res.data.guesses.length - 1);
      setInput("");
      if (res.data.finished && res.data.mode === "daily") {
        onGameOver(res.data.score);
        reloadUser().catch(() => {});
      }
    } catch (e) {
      // A made-up word doesn't use up a try: the row shakes and stays for editing.
      if ((e as { code?: string }).code === "functions/invalid-argument") say(t("wordsprint.notInList"), true);
      else toast.error(errorText(e, t("wordsprint.checkFailed")));
    } finally {
      setBusy(false);
    }
  }, [game, busy, input, onGameOver, reloadUser, say]);

  const press = useCallback((key: string) => {
    if (!game || game.finished) return;
    if (key === "enter") return void submit();
    if (key === "back") return setInput((s) => s.slice(0, -1));
    if (/^[a-z]$/.test(key)) setInput((s) => (s.length < LENGTH ? s + key : s));
  }, [game, submit]);

  // A physical keyboard works too.
  useEffect(() => {
    if (!game || game.finished) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable]")) return;
      const key = e.key === "Enter" ? "enter" : e.key === "Backspace" ? "back" : e.key.toLowerCase();
      if (key !== "enter" && key !== "back" && !/^[a-z]$/.test(key)) return;
      e.preventDefault();
      press(key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [game, press]);

  // The best thing learned about each letter so far colors its key.
  const keyState = useMemo(() => {
    const best: Record<string, LetterResult> = {};
    for (const { guess, feedback } of game?.guesses || []) {
      [...guess].forEach((ch, i) => {
        if (!best[ch] || RANK[feedback[i]] > RANK[best[ch]]) best[ch] = feedback[i];
      });
    }
    return best;
  }, [game]);

  const share = async () => {
    if (!game) return;
    const text = `SUper WordSprint ${shortDate(game.day)} ${game.solved ? game.guesses.length : "X"}/${TRIES}\n\n`
      + game.guesses.map((g) => g.feedback.map((f) => EMOJI[f]).join("")).join("\n");
    if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
      try { await navigator.share({ text }); return; } catch (e) { if ((e as Error).name === "AbortError") return; }
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("wordsprint.copied"));
    } catch {
      toast.error(t("wordsprint.copyFailed"));
    }
  };

  const left = msUntilTashkentMidnight(now);
  const countdown = t("wordsprint.countdown", { h: Math.floor(left / 3_600_000), m: Math.floor((left % 3_600_000) / 60_000) });

  const statsRow = stats && stats.played > 0 && (
    <dl className="grid grid-cols-4 gap-2 text-center">
      {[
        ["streak", streak],
        ["maxStreak", stats.maxStreak],
        ["played", stats.played],
        ["won", `${Math.round((stats.wins / stats.played) * 100)}%`],
      ].map(([key, value]) => (
        <div key={key}>
          <dd className={`font-brand text-2xl font-bold tracking-tight tabular-nums ${key === "streak" && streak > 0 ? "text-primary" : ""}`}>{value}</dd>
          <dt className="text-xs text-muted-foreground">{t(`wordsprint.stats.${key}`)}</dt>
        </div>
      ))}
    </dl>
  );

  // ---- Start: today's word or practice ----
  if (!game) {
    return (
      <div className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
        <div>
          <h2 className="font-brand text-2xl font-bold tracking-tight">{t("wordsprint.title")}</h2>
          <p className="mt-2 text-muted-foreground">{t("wordsprint.rules")}</p>
        </div>
        <ul className="grid w-full gap-2 text-left text-sm" aria-label={t("wordsprint.colorsAria")}>
          {([["correct", "S"], ["present", "A"], ["absent", "X"]] as const).map(([r, ch]) => (
            <li key={r} className="flex items-center gap-3">
              <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg font-bold ${TILE[r]}`}>{ch}</span>
              {t(`wordsprint.legend.${r}`)}
            </li>
          ))}
        </ul>
        <div className="flex w-full flex-col gap-2.5">
          <Button size="lg" onClick={() => start("daily")} disabled={busy}>
            {doneToday ? t("wordsprint.seeToday") : t("wordsprint.playToday")}
          </Button>
          <Button size="lg" variant="outline" onClick={() => start("practice")} disabled={busy}>{t("wordsprint.practice")}</Button>
        </div>
        <p className="text-sm text-muted-foreground">
          {doneToday ? t("wordsprint.nextIn", { time: countdown }) : t("wordsprint.dailyHint")}
        </p>
        {statsRow && <div className="w-full border-t border-border pt-5">{statsRow}</div>}
      </div>
    );
  }

  // ---- The board ----
  const rows = Array.from({ length: TRIES }, (_, i) =>
    game.guesses[i] || (i === game.guesses.length && !game.finished ? { guess: input, feedback: null } : null));

  return (
    <div className="flex w-full max-w-md flex-col items-center gap-4">
      <p className="text-sm font-semibold text-muted-foreground">
        {game.mode === "daily" ? `${t("wordsprint.todaysWord")} · ${shortDate(game.day)}` : t("wordsprint.practiceShort")}
      </p>

      <div className="grid gap-1.5 sm:gap-2" role="group" aria-label={t("wordsprint.guessesAria")}>
        {rows.map((row, r) => {
          const current = r === game.guesses.length && !game.finished;
          return (
            <div
              key={current ? `row-${r}-${shake}` : `row-${r}`}
              className={`grid grid-cols-5 gap-1.5 sm:gap-2 ${current && shake ? "animate-ws-shake motion-reduce:animate-none" : ""}`}
              aria-label={row?.feedback ? `${row.guess.toUpperCase()}: ${row.feedback.map((f, i) => `${row.guess[i].toUpperCase()} ${t(`wordsprint.aria.${f}`)}`).join(", ")}` : undefined}
            >
              {Array.from({ length: LENGTH }, (_, c) => {
                const letter = row?.guess?.[c] || "";
                const result = row?.feedback?.[c] as LetterResult | undefined;
                const flip = result && r === revealRow;
                return (
                  <div
                    key={`${c}-${letter}`}
                    style={flip ? { animationDelay: `${c * 90}ms` } : undefined}
                    className={`flex size-[3.25rem] items-center justify-center rounded-xl border-2 font-brand text-2xl font-bold uppercase sm:size-14 ${
                      result ? TILE[result] : letter ? "border-foreground/70 animate-ws-pop motion-reduce:animate-none" : "border-border"
                    } ${flip ? "animate-ws-flip motion-reduce:animate-none" : ""}`}
                  >
                    {letter}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      <p className="h-5 text-sm font-semibold" aria-live="polite">{note}</p>

      {game.finished ? (
        <div className="w-full space-y-5 text-center">
          <div>
            <p className="font-brand text-2xl font-bold tracking-tight">
              {game.solved ? (game.guesses.length === 1 ? t("wordsprint.firstTry") : t("wordsprint.solvedIn", { n: game.guesses.length, tries: TRIES })) : t("wordsprint.notThisTime")}
            </p>
            {!game.solved && game.word && (
              <p className="mt-1 text-muted-foreground">{tRich("wordsprint.wordWas", { word: game.word, b: (chunks: React.ReactNode) => <span className="font-brand font-bold tracking-wide text-primary uppercase">{chunks}</span> })}</p>
            )}
            {game.mode === "daily" && game.solved && (
              <p className="mt-1 text-sm text-muted-foreground">{tRich("wordsprint.points", { points: game.score.toLocaleString(intlLocale()), b: (chunks: React.ReactNode) => <span className="font-semibold text-foreground tabular-nums">{chunks}</span> })}</p>
            )}
          </div>

          {game.mode === "daily" ? (
            <>
              {statsRow}
              <p className="text-sm text-muted-foreground">{tRich("wordsprint.nextInRich", { time: countdown, b: (chunks: React.ReactNode) => <span className="font-semibold text-foreground tabular-nums">{chunks}</span> })}</p>
              <div className="flex flex-col justify-center gap-2.5 sm:flex-row">
                <Button size="lg" onClick={share}><Share2 data-icon="inline-start" /> {t("profile.share")}</Button>
                <Button size="lg" variant="outline" onClick={() => start("practice")} disabled={busy}>{t("wordsprint.practice")}</Button>
              </div>
            </>
          ) : (
            <div className="flex flex-col justify-center gap-2.5 sm:flex-row">
              <Button size="lg" onClick={() => start("practice")} disabled={busy} autoFocus>{t("wordsprint.nextWord")}</Button>
              {!doneToday && <Button size="lg" variant="outline" onClick={() => start("daily")} disabled={busy}>{t("wordsprint.todaysWord")}</Button>}
            </div>
          )}
        </div>
      ) : (
        // Tap keyboard: keys don't take focus, so Enter on a physical keyboard never "clicks" one.
        <div className="-mx-2 w-[calc(100%+1rem)] space-y-1.5 select-none sm:mx-0 sm:w-full" aria-label={t("wordsprint.keyboard")}>
          {KEY_ROWS.map((keys, i) => (
            <div key={keys} className="flex justify-center gap-1.5">
              {i === 2 && (
                <KeyButton label={t("wordsprint.enter")} wide onPress={() => press("enter")} disabled={busy}>
                  <span className="text-xs font-bold">{t("wordsprint.enter")}</span>
                </KeyButton>
              )}
              {[...keys].map((k) => (
                <KeyButton key={k} label={k.toUpperCase()} state={keyState[k]} onPress={() => press(k)}>
                  {k.toUpperCase()}
                </KeyButton>
              ))}
              {i === 2 && (
                <KeyButton label={t("wordsprint.deleteLetter")} wide onPress={() => press("back")}>
                  <Delete className="size-5" />
                </KeyButton>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function KeyButton({ label, state, wide, disabled, onPress, children }: {
  label: string;
  state?: LetterResult;
  wide?: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      disabled={disabled}
      onPointerDown={(e) => e.preventDefault()}
      onClick={onPress}
      className={`btn-spring flex h-12 min-w-0 items-center justify-center rounded-lg text-sm font-bold sm:h-14 sm:text-base ${
        wide ? "flex-[1.5]" : "flex-1"
      } ${state ? KEY[state] : "bg-secondary text-foreground hover:bg-muted"} disabled:opacity-60`}
    >
      {children}
    </button>
  );
}
