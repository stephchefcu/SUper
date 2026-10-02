"use client";

import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { Star } from "lucide-react";
import { toast } from "sonner";
import { db, functions } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/lib/errors";

const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const LABELS = ["", "Poor", "Fair", "Good", "Great", "Excellent"];

// "How was it?" for people who were checked in, from the end of the event for 7 days. One rating
// each; the organizer sees it without a name once enough people have rated (see rateEvent).
export function RateEventCard({ eventId, uid, endMs }: { eventId: string; uid: string; endMs: number }) {
  const [state, setState] = useState<"loading" | "open" | "done">("loading");
  const [score, setScore] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [held, setHeld] = useState(false);

  useEffect(() => {
    getDoc(doc(db, "events", eventId, "ratings", uid))
      .then((snap) => {
        setHeld(!!snap.data()?.isQuarantined);
        setState(snap.exists() ? "done" : "open");
      })
      .catch(() => setState("open"));
  }, [eventId, uid]);

  const now = Date.now();
  if (now < endMs || now > endMs + WINDOW_MS || state === "loading") return null;

  const submit = async () => {
    if (!score) {
      toast.error("Pick from 1 to 5 stars first.");
      return;
    }
    try {
      const res = await httpsCallable<{ eventId: string; score: number; comment: string }, { held: boolean }>(functions, "rateEvent")({ eventId, score, comment: comment.trim() });
      setHeld(res.data.held);
      setState("done");
    } catch (e) {
      if ((e as { code?: string })?.code === "functions/already-exists") setState("done");
      else toast.error(errorText(e, "Couldn't send your rating. Try again."));
    }
  };

  if (state === "done") {
    return (
      <section id="rate" className="rounded-2xl border border-border bg-card p-5">
        <p className="font-semibold">Thanks for rating this event</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {held ? "Your comment is being checked before the organizers see it. " : ""}
          Organizers see ratings without names, and only once at least 5 people have rated.
        </p>
      </section>
    );
  }

  const shown = hover || score;
  return (
    <section id="rate" className="rounded-2xl border border-border bg-card p-5">
      <p className="font-semibold">How was it?</p>
      <p className="mt-1 text-sm text-muted-foreground">Your rating goes to the organizers without your name. Only people who were checked in can rate.</p>
      <div className="mt-4 flex items-center gap-1" role="radiogroup" aria-label="Rating" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={score === n}
            aria-label={`${n} star${n === 1 ? "" : "s"}, ${LABELS[n]}`}
            onClick={() => setScore(n)}
            onMouseEnter={() => setHover(n)}
            className="rounded-lg p-1 transition-transform active:scale-90"
          >
            <Star className={`size-8 ${n <= shown ? "fill-primary text-primary" : "text-muted-foreground/40"}`} />
          </button>
        ))}
        <span className="ml-2 text-sm font-medium text-muted-foreground">{shown ? LABELS[shown] : ""}</span>
      </div>
      <Textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        maxLength={500}
        placeholder="Anything the organizers should know? (optional)"
        aria-label="Comment for the organizers"
        className="mt-4 min-h-[88px] resize-none"
      />
      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">{comment.length}/500</span>
        <Button onClick={submit}>Send rating</Button>
      </div>
    </section>
  );
}
