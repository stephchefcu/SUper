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
import { t } from "@/i18n/translate";
import { useNow } from "@/lib/use-now";

const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
// Star labels: rate.labels.1 … rate.labels.5
const label = (n: number) => (n >= 1 && n <= 5 ? t(`rate.labels.${n}`) : "");

// "How was it?" for people who were checked in, from the end of the event for 7 days. One rating
// each; the organizer sees it without a name once enough people have rated (see rateEvent).
export function RateEventCard({ eventId, uid, endMs }: { eventId: string; uid: string; endMs: number }) {
  const now = useNow();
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

  if (now < endMs || now > endMs + WINDOW_MS || state === "loading") return null;

  const submit = async () => {
    if (!score) {
      toast.error(t("rate.pickStars"));
      return;
    }
    try {
      const res = await httpsCallable<{ eventId: string; score: number; comment: string }, { held: boolean }>(functions, "rateEvent")({ eventId, score, comment: comment.trim() });
      setHeld(res.data.held);
      setState("done");
    } catch (e) {
      if ((e as { code?: string })?.code === "functions/already-exists") setState("done");
      else toast.error(errorText(e, t("rate.failed")));
    }
  };

  if (state === "done") {
    return (
      <section id="rate" className="rounded-2xl border border-border bg-card p-5">
        <p className="font-semibold">{t("rate.thanks")}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {held ? `${t("rate.held")} ` : ""}
          {t("rate.anonymous")}
        </p>
      </section>
    );
  }

  const shown = hover || score;
  return (
    <section id="rate" className="rounded-2xl border border-border bg-card p-5">
      <p className="font-semibold">{t("rate.title")}</p>
      <p className="mt-1 text-sm text-muted-foreground">{t("rate.intro")}</p>
      <div className="mt-4 flex items-center gap-1" role="radiogroup" aria-label={t("rate.rating")} onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={score === n}
            aria-label={t("rate.starAria", { count: n, label: label(n) })}
            onClick={() => setScore(n)}
            onMouseEnter={() => setHover(n)}
            className="rounded-lg p-1 transition-transform active:scale-90"
          >
            <Star className={`size-8 ${n <= shown ? "fill-primary text-primary" : "text-muted-foreground/40"}`} />
          </button>
        ))}
        <span className="ml-2 text-sm font-medium text-muted-foreground">{shown ? label(shown) : ""}</span>
      </div>
      <Textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        maxLength={500}
        placeholder={t("rate.commentPlaceholder")}
        aria-label={t("rate.commentAria")}
        className="mt-4 min-h-[88px] resize-none"
      />
      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground">{comment.length}/500</span>
        <Button onClick={submit}>{t("rate.send")}</Button>
      </div>
    </section>
  );
}
