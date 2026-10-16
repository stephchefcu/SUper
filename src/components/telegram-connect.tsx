"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { confirmAction } from "@/components/app-dialogs";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";

type Linked = { chatId: number; username?: string | null; firstName?: string | null } | null;

// Notifications through the SUper bot: Connect gives a one-time t.me link (createTelegramLink), the
// student presses Start in Telegram, and the account doc's telegram field (watched live) flips this
// to Connected. Disconnect (or /stop in the chat) turns it off.
export function TelegramConnect() {
  const { user } = useAuth();
  const [linked, setLinked] = useState<Linked | undefined>(undefined);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    return onSnapshot(doc(db, `users/${user.uid}/private/account`), (snap) => {
      const telegram = (snap.data()?.telegram as Linked) || null;
      setLinked(telegram);
      if (telegram) setLink(null);
    }, () => setLinked(null));
  }, [user]);

  const connect = async () => {
    setBusy(true);
    try {
      const res = await httpsCallable<object, { url: string }>(functions, "createTelegramLink")({});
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
        <a href={link} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: "sm", className: "shrink-0" })}>
          <Send data-icon="inline-start" /> {t("telegram.open")}
        </a>
      ) : (
        <Button size="sm" onClick={connect} loading={busy} disabled={busy} className="shrink-0">{t("telegram.connect")}</Button>
      )}
    </div>
  );
}
