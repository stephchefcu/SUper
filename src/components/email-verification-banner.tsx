"use client";

// Application Shell: Email Confirmation Banner, shown to email/password accounts whose address isn't
// confirmed yet. Posting, replying, chat, applications and submissions need a confirmed email (the
// server checks: requireVerifiedEmail), so it can't be dismissed. It goes once the email is verified:
// the user is reloaded when the tab regains focus, and the ID token is refreshed so the new state
// reaches the server and the rules at once.
import { useCallback, useEffect, useState } from "react";
import { sendEmailVerification } from "firebase/auth";
import { toast } from "sonner";
import { auth } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/translate";

const SENDS_KEY = "emailVerificationSends";
const HOUR = 3600e3;
const MAX_SENDS_PER_HOUR = 3;

// Browser storage can be unavailable (private mode, blocked site data); the banner still works.
function readStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeStorage(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* ignore */ }
}

/** True for an email-and-password account whose address isn't confirmed yet (checked with Firebase). */
async function needsVerifying() {
  const current = auth.currentUser;
  if (!current || !current.providerData.some(p => p.providerId === "password")) return false;
  const wasVerified = current.emailVerified;
  await current.reload().catch(() => {});
  const verified = !!auth.currentUser?.emailVerified;
  if (verified && !wasVerified) await auth.currentUser?.getIdToken(true).catch(() => {});
  return !verified;
}

/** What Firebase already knows, without asking the server: lets the banner appear with the page. */
function lastKnownUnverified() {
  const current = auth.currentUser;
  return !!current && !current.emailVerified && current.providerData.some(p => p.providerId === "password");
}

export function EmailVerificationBanner() {
  const [visible, setVisible] = useState(lastKnownUnverified);
  const [sending, setSending] = useState(false);

  const refresh = useCallback(() => needsVerifying().then(setVisible), []);

  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  const resend = async () => {
    const current = auth.currentUser;
    if (!current) return;
    let sends: number[] = [];
    try { sends = JSON.parse(readStorage(SENDS_KEY) || "[]"); } catch { sends = []; }
    sends = sends.filter(t => Date.now() - t < HOUR);
    if (sends.length >= MAX_SENDS_PER_HOUR) {
      toast.error(t("verifyEmail.limit"));
      return;
    }
    setSending(true);
    try {
      await sendEmailVerification(current);
      writeStorage(SENDS_KEY, JSON.stringify([...sends, Date.now()]));
      toast.success(t("verifyEmail.sent", { email: current.email || "" }));
    } catch {
      toast.error(t("verifyEmail.failed"));
    } finally {
      setSending(false);
    }
  };

  if (!visible) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-border bg-secondary px-4 py-2.5 text-sm md:px-8">
      <p className="flex-1 min-w-[200px] font-medium">{t("verifyEmail.prompt")}</p>
      <Button onClick={resend} disabled={sending} size="sm" variant="outline">
        {sending ? t("verifyEmail.sending") : t("verifyEmail.resend")}
      </Button>
    </div>
  );
}
