"use client";

import { useEffect, useRef, useState } from "react";
import { arrayUnion, doc, onSnapshot, updateDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { Send, X } from "lucide-react";
import { toast } from "sonner";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { confirmAction } from "@/components/app-dialogs";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";

type Linked = { chatId: number; username?: string | null; firstName?: string | null } | null;

// Notifications through the SUper bot: Connect gives a one-time t.me link (createTelegramLink), the
// student presses Start in Telegram, and the account doc's telegram field (watched live) flips to
// connected. Disconnect (or /stop in the chat) turns it off. Used by the settings card, the home
// prompt and the bell.
export function useTelegramLink() {
  const { user } = useAuth();
  const [linked, setLinked] = useState<Linked | undefined>(undefined);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = useRef(false);

  useEffect(() => {
    if (!user) return;
    return onSnapshot(doc(db, `users/${user.uid}/private/account`), (snap) => {
      const telegram = (snap.data()?.telegram as Linked) || null;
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

  return { linked, link, busy, connect, disconnect };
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
  const { linked, link, busy, connect, disconnect } = useTelegramLink();
  const who = linked?.username ? `@${linked.username}` : linked?.firstName || "";
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-secondary p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Send className="size-4" /></span>
        <div className="min-w-0">
          <p className="text-sm font-semibold">{linked ? t("telegram.connectedTitle") : t("telegram.title")}</p>
          <p className="text-sm text-muted-foreground">
            {linked === undefined ? t("common.loading")
              : linked ? (who ? t("telegram.connectedAs", { who }) : t("telegram.connectedHint"))
              : link ? t("telegram.pressStart")
              : t("telegram.hint")}
          </p>
        </div>
      </div>
      {linked === undefined ? null : linked ? (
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
  const { linked, link, busy, connect } = useTelegramLink();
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
    <div className="relative flex flex-col gap-4 rounded-3xl border border-border p-5 sm:flex-row sm:items-center sm:p-6">
      <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground"><Send className="size-5" /></span>
      <div className="min-w-0 flex-1 pr-6 sm:pr-0">
        <p className="font-brand text-lg font-bold tracking-tight">{t("telegram.promptTitle")}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{link ? t("telegram.pressStart") : t("telegram.promptBody")}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {link ? <OpenTelegramLink href={link} /> : (
          <Button onClick={connect} loading={busy} disabled={busy}>{t("telegram.connect")}</Button>
        )}
        <Button variant="ghost" onClick={notNow} className="hidden text-muted-foreground sm:inline-flex">{t("telegram.notNow")}</Button>
      </div>
      <button type="button" onClick={notNow} aria-label={t("telegram.notNow")} className="absolute top-3 right-3 rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground sm:hidden">
        <X className="size-4" />
      </button>
    </div>
  );
}

/** The bell's footer for students who haven't connected: one tap to get notifications in Telegram. */
export function TelegramBellLink() {
  const { linked, link, busy, connect } = useTelegramLink();
  if (linked !== null) return null;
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
