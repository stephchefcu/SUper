"use client";

// Door QR check-in. Organizers open this page on a laptop at the door: it shows a QR that changes
// every 15 seconds (so a photo of it sent around stops working). Students scan it with their phone
// camera, which opens this same page with the code, and that checks them in.
import { Suspense, use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { doc, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { QRCodeSVG } from "qrcode.react";
import { CheckCircle2, Expand, Loader2, XCircle } from "lucide-react";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { BackLink, PageMessage } from "@/components/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";
import { checkInNote } from "@/lib/check-in";
import { useNow } from "@/lib/use-now";

export default function DoorPage(props: { params: Promise<{ id: string }> }) {
  const { id } = use(props.params);
  return (
    <Suspense fallback={null}>
      <Door id={id} />
    </Suspense>
  );
}

function Door({ id }: { id: string }) {
  const params = useSearchParams();
  const code = params.get("c");
  const w = params.get("w");
  return code && w ? <StudentCheckIn id={id} code={code} w={Number(w)} /> : <DoorScreen id={id} />;
}

// The same code the server computes: HMAC-SHA256 of "eventId:window" with the event's door secret,
// base64url, first 12 characters.
async function doorCode(secret: string, eventId: string, w: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${eventId}:${w}`)));
  let bin = "";
  sig.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 12);
}

function DoorScreen({ id }: { id: string }) {
  const [secret, setSecret] = useState<{ secret: string; windowMs: number } | null>(null);
  const [error, setError] = useState("");
  const [qr, setQr] = useState<{ url: string; w: number } | null>(null);
  const [left, setLeft] = useState(1);
  const [event, setEvent] = useState<{ title: string; checkedInCount: number; registeredCount: number; startMs: number; endMs: number | null } | null>(null);
  const now = useNow();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    httpsCallable<{ eventId: string }, { secret: string; windowMs: number }>(functions, "getDoorSecret")({ eventId: id })
      .then((r) => setSecret(r.data))
      .catch((e) => setError(errorText(e)));
    return onSnapshot(doc(db, "events", id), (snap) => {
      const e = snap.data();
      if (e) setEvent({
        title: e.title, checkedInCount: e.checkedInCount || 0, registeredCount: e.registeredCount || 0,
        startMs: e.startDateTime?.toMillis?.() ?? 0, endMs: e.endDateTime?.toMillis?.() ?? null,
      });
    }, () => {});
  }, [id]);

  useEffect(() => {
    if (!secret) return;
    let current = -1;
    const tick = async () => {
      const now = Date.now();
      const w = Math.floor(now / secret.windowMs);
      setLeft(1 - (now % secret.windowMs) / secret.windowMs);
      if (w === current) return;
      current = w;
      const c = await doorCode(secret.secret, id, w);
      setQr({ url: `${window.location.origin}/events/${id}/door?c=${c}&w=${w}`, w });
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [secret, id]);

  const note = event ? checkInNote(event.startMs, event.endMs, now) : "";

  if (error) return <PageMessage>{error} <Link href={`/events/${id}`} className="font-semibold text-primary hover:underline">{t("eventForm.backToEvent")}</Link></PageMessage>;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink href={`/events/${id}`} label={t("eventForm.backToEvent")} />
      <div ref={box} className="flex flex-col items-center gap-6 rounded-3xl border border-border bg-card p-6 text-center sm:p-10">
        <div>
          <p className="text-sm font-semibold text-muted-foreground">{t("door.scanToCheckIn")}</p>
          <h1 className="mt-1 font-brand text-3xl leading-tight font-bold tracking-tight sm:text-4xl">{event?.title || "…"}</h1>
        </div>
        {/* Before the window, students who scan are told when it opens; say it here first. */}
        {note && <p role="status" className="rounded-2xl bg-secondary px-4 py-3 text-sm font-semibold">{note}</p>}
        <div className="rounded-3xl bg-white p-5 shadow-sm">
          {qr ? <QRCodeSVG value={qr.url} size={320} marginSize={1} className="size-[min(70vw,320px)]" aria-label={t("door.qrLabel")} />
            : <div className="flex size-[min(70vw,320px)] items-center justify-center"><Loader2 className="size-8 animate-spin text-muted-foreground" /></div>}
        </div>
        <div className="w-full max-w-xs space-y-1.5">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${left * 100}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">{t("door.changes")}</p>
        </div>
        {event && (
          <p className="font-brand text-2xl font-bold tracking-tight tabular-nums" aria-live="polite">
            {t("door.checkedIn", { n: event.checkedInCount, total: event.registeredCount })}
          </p>
        )}
        {/* iPhones can't show a page element full screen: no button there */}
        {typeof document !== "undefined" && document.fullscreenEnabled && (
          <Button variant="outline" onClick={() => box.current?.requestFullscreen?.().catch(() => {})}>
            <Expand data-icon="inline-start" /> {t("door.fullScreen")}
          </Button>
        )}
      </div>
      <p className="text-center text-sm text-muted-foreground">{t("door.hint")}</p>
    </div>
  );
}

function StudentCheckIn({ id, code, w }: { id: string; code: string; w: number }) {
  const { user, loading } = useAuth();
  const [state, setState] = useState<{ kind: "busy" } | { kind: "done"; duplicate: boolean; title: string } | { kind: "error"; message: string }>({ kind: "busy" });
  const sent = useRef(false);

  useEffect(() => {
    if (loading || !user || sent.current) return;
    sent.current = true;
    httpsCallable<{ eventId: string; code: string; w: number }, { result: "checkedIn" | "duplicate"; title: string }>(functions, "doorCheckIn")({ eventId: id, code, w })
      .then((r) => {
        setState({ kind: "done", duplicate: r.data.result === "duplicate", title: r.data.title });
        try { navigator.vibrate?.(80); } catch { /* not supported */ }
      })
      .catch((e) => setState({ kind: "error", message: errorText(e) }));
  }, [loading, user, id, code, w]);

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-4 text-center">
      {state.kind === "busy" && <><Loader2 className="size-10 animate-spin text-muted-foreground" /><p className="font-semibold">{t("door.checkingIn")}</p></>}
      {state.kind === "done" && (
        <>
          <span className="flex size-20 items-center justify-center rounded-full bg-success/15 text-success"><CheckCircle2 className="size-10" /></span>
          <h1 className="font-brand text-3xl font-bold tracking-tight">{state.duplicate ? t("door.already") : t("door.welcome")}</h1>
          <p className="text-muted-foreground">{t("door.checkedInTo", { title: state.title })}</p>
          <Link href={`/events/${id}`} className={buttonVariants()}>{t("door.openEvent")}</Link>
        </>
      )}
      {state.kind === "error" && (
        <>
          <span className="flex size-20 items-center justify-center rounded-full bg-destructive/10 text-destructive"><XCircle className="size-10" /></span>
          <h1 className="font-brand text-2xl font-bold tracking-tight">{t("door.failed")}</h1>
          <p className="text-muted-foreground">{state.message}</p>
          <Link href={`/events/${id}`} className={buttonVariants({ variant: "outline" })}>{t("door.openEvent")}</Link>
        </>
      )}
    </div>
  );
}
