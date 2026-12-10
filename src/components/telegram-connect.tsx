"use client";

import { useEffect, useRef, useState } from "react";
import { arrayUnion, doc, onSnapshot, updateDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { Send, X } from "lucide-react";
import { toast } from "sonner";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { confirmAction } from "@/components/app-dialogs";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";

type Linked = { chatId: number; username?: string | null; firstName?: string | null } | null;
type Pending = { username?: string | null; firstName?: string | null; expiresAt?: { toMillis?: () => number } } | null;

// Notifications through the SUper bot: Connect gives a one-time t.me link (createTelegramLink), the
// student presses Start in Telegram, the bot sends that chat a 6-digit code, and the student types it
// here (confirmTelegramLink): only then is the chat linked, so a link opened by someone else connects
// nothing. The account doc's telegramPending / telegram fields (watched live) drive what's shown. Disconnect (or /stop in the chat) turns it off. Used by the settings card, the home
// prompt and the bell.
export function useTelegramLink() {
  const { user } = useAuth();
  const [linked, setLinked] = useState<Linked | undefined>(undefined);
  const [pending, setPending] = useState<Pending>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = useRef(false);

  useEffect(() => {
    if (!user) return;
    return onSnapshot(doc(db, `users/${user.uid}/private/account`), (snap) => {
      const telegram = (snap.data()?.telegram as Linked) || null;
      const waitingFor = (snap.data()?.telegramPending as Pending) || null;
      const live = waitingFor && (waitingFor.expiresAt?.toMillis?.() ?? 0) > Date.now();
      setPending(!telegram && live ? waitingFor : null);
      setLinked(telegram);
      if (telegram) {
        setLink(null);
        // Just connected from this screen (they pressed Start in Telegram).
        if (waiting.current) toast.success(t("telegram.nowConnected"));
        waiting.current = false;
      }
    }, () => setLinked(null));
  }, [user]);

  const connect = async () => {
    setBusy(true);
    try {
      const res = await httpsCallable<object, { url: string }>(functions, "createTelegramLink")({});
      waiting.current = true;
      setLink(res.data.url);
    } catch (e) {
      toast.error(errorText(e, t("telegram.linkFailed")));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!await confirmAction({ title: t("telegram.disconnectTitle"), description: t("telegram.disconnectBody"), confirmLabel: t("telegram.disconnect") })) return;
    setBusy(true);
    try {
      await httpsCallable(functions, "unlinkTelegram")({});
      toast.success(t("telegram.disconnected"));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  // The digits from the bot (or cancel: "that wasn't me"). Returns whether the chat is now linked.
  const confirm = async (code: string | null) => {
    setBusy(true);
    try {
      await httpsCallable(functions, "confirmTelegramLink")(code === null ? { cancel: true } : { code });
      if (code === null) toast.success(t("telegram.cancelled"));
      setLink(null);
    } catch (e) {
      toast.error(errorText(e, t("telegram.confirmFailed")));
    } finally {
      setBusy(false);
    }
  };

  return { linked, pending, link, busy, connect, disconnect, confirm };
}

/** The 6-digit code the bot sent, while a connection waits for it. */
function TelegramCodeForm({ pending, busy, confirm, compact = false }: {
  pending: NonNullable<Pending>; busy: boolean; confirm: (code: string | null) => Promise<void>; compact?: boolean;
}) {
  const [code, setCode] = useState("");
  const who = pending.username ? `@${pending.username}` : pending.firstName || "";
  return (
    <form
      className="flex w-full flex-col gap-2"
      onSubmit={(e) => { e.preventDefault(); if (code.length === 6) void confirm(code); }}
    >
      {!compact && <p className="text-sm text-muted-foreground">{who ? t("telegram.enterCode", { who }) : t("telegram.enterCodePlain")}</p>}
      <div className="flex items-center gap-2">
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123456"
          aria-label={t("telegram.codeLabel")}
          className="h-8 w-28 font-mono tracking-widest"
        />
        <Button type="submit" size="sm" loading={busy} disabled={busy || code.length !== 6} className="shrink-0">{t("telegram.confirm")}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void confirm(null)} className="shrink-0 text-muted-foreground">{t("telegram.cancelLink")}</Button>
      </div>
    </form>
  );
}

function OpenTelegramLink({ href, className = "" }: { href: string; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: "sm", className: `shrink-0 ${className}` })}>
      <Send data-icon="inline-start" /> {t("telegram.open")}
    </a>
  );
}

/** Profile > Settings > Notifications: connect, see who's connected, disconnect. */
export function TelegramConnect() {
  const { linked, pending, link, busy, connect, disconnect, confirm } = useTelegramLink();
  const who = linked?.username ? `@${linked.username}` : linked?.firstName || "";
  if (pending && !linked) {
    return (
      <div className="flex gap-3 rounded-2xl bg-secondary p-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Send className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="mb-1 text-sm font-semibold">{t("telegram.title")}</p>
          <TelegramCodeForm pending={pending} busy={busy} confirm={confirm} />
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-secondary p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Send className="size-4" /></span>
        <div className="min-w-0">
          <p className="text-sm font-semibold">{linked ? t("telegram.connectedTitle") : t("telegram.title")}</p>
          {/* While loading: two lines on phones, like the hint that usually replaces it */}
          <p className={`text-sm text-muted-foreground ${linked === undefined ? "min-h-[2lh] sm:min-h-0" : ""}`}>
            {linked === undefined ? t("common.loading")
              : linked ? (who ? t("telegram.connectedAs", { who }) : t("telegram.connectedHint"))
              : link ? t("telegram.pressStart")
              : t("telegram.hint")}
          </p>
        </div>
      </div>
      {/* While loading: an invisible button holds the button's place, so nothing moves when it appears */}
      {linked === undefined ? (
        <Button size="sm" tabIndex={-1} aria-hidden className="invisible shrink-0">{t("telegram.connect")}</Button>
      ) : linked ? (
        <Button variant="outline" size="sm" onClick={disconnect} disabled={busy} className="shrink-0">{t("telegram.disconnect")}</Button>
      ) : link ? (
        <OpenTelegramLink href={link} />
      ) : (
        <Button size="sm" onClick={connect} loading={busy} disabled={busy} className="shrink-0">{t("telegram.connect")}</Button>
      )}
    </div>
  );
}

const PROMPT_ID = "telegramPrompt"; // kept in dismissedAnnouncements, like dismissed announcements

/** Home: invites students who haven't connected yet; "Not now" hides it on every device. */
export function TelegramPrompt() {
  const { user } = useAuth();
  const { linked, pending, link, busy, connect, confirm } = useTelegramLink();
  const [hidden, setHidden] = useState(false);
  const dismissed = (user?.userData?.dismissedAnnouncements as string[] | undefined)?.includes(PROMPT_ID);
  if (!user || hidden || dismissed || linked !== null) return null;

  const notNow = async () => {
    setHidden(true);
    try {
      await updateDoc(doc(db, `users/${user.uid}/private/account`), { dismissedAnnouncements: arrayUnion(PROMPT_ID) });
    } catch (e) {
      console.error("Couldn't save the dismissal:", e);
    }
  };

  return (
    <div className="@container relative rounded-2xl border border-border">
    <div className="flex flex-col gap-4 p-5 @2xl:flex-row @2xl:items-center @2xl:p-6">
      <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground"><Send className="size-5" /></span>
      <div className="min-w-0 flex-1 pr-6 @2xl:pr-0">
        <p className="font-brand text-lg font-bold tracking-tight">{t("telegram.promptTitle")}</p>
        {pending ? <div className="mt-1"><TelegramCodeForm pending={pending} busy={busy} confirm={confirm} /></div> : (
          <p className="mt-0.5 text-sm text-muted-foreground">{link ? t("telegram.pressStart") : t("telegram.promptBody")}</p>
        )}
      </div>
      <div className={`flex shrink-0 items-center gap-2 ${pending ? "hidden" : ""}`}>
        {link ? <OpenTelegramLink href={link} /> : (
          <Button onClick={connect} loading={busy} disabled={busy}>{t("telegram.connect")}</Button>
        )}
        <Button variant="ghost" onClick={notNow} className="hidden text-muted-foreground @2xl:inline-flex">{t("telegram.notNow")}</Button>
      </div>
      <button type="button" onClick={notNow} aria-label={t("telegram.notNow")} className="absolute top-3 right-3 rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground @2xl:hidden">
        <X className="size-4" />
      </button>
    </div>
    </div>
  );
}

/** The bell's footer for students who haven't connected: one tap to get notifications in Telegram. */
export function TelegramBellLink() {
  const { linked, pending, link, busy, connect, confirm } = useTelegramLink();
  if (linked !== null) return null;
  if (pending) {
    return (
      <div className="border-t border-border bg-secondary/60 px-4 py-3">
        <p className="mb-2 flex items-center gap-2 text-sm"><Send className="size-4 shrink-0 text-primary" /> {t("telegram.enterCodePlain")}</p>
        <TelegramCodeForm pending={pending} busy={busy} confirm={confirm} compact />
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-3 border-t border-border bg-secondary/60 px-4 py-3">
      <p className="flex min-w-0 items-center gap-2 text-sm">
        <Send className="size-4 shrink-0 text-primary" />
        <span className="min-w-0">{link ? t("telegram.pressStartShort") : t("telegram.bellPrompt")}</span>
      </p>
      {link ? <OpenTelegramLink href={link} className="h-8" /> : (
        <Button size="sm" variant="outline" onClick={connect} loading={busy} disabled={busy} className="h-8 shrink-0">{t("telegram.connectShort")}</Button>
      )}
    </div>
  );
}
