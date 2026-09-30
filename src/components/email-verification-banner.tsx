"use client";

// Application Shell: Email Confirmation Banner. Soft verification that never blocks anything: shown
// only to email/password accounts whose address is not verified yet. Dismissing hides it for 7 days;
// it disappears for good once the email is verified (the user is reloaded when the tab regains focus).
import { useCallback, useEffect, useState } from "react";
import { sendEmailVerification } from "firebase/auth";
import { X } from "lucide-react";
import { toast } from "sonner";
import { auth } from "@/lib/firebase";
import { Button } from "@/components/ui/button";

const DISMISSED_KEY = "emailBannerDismissedUntil";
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

export function EmailVerificationBanner() {
  const [visible, setVisible] = useState(false);
  const [sending, setSending] = useState(false);

  const refresh = useCallback(async () => {
    const current = auth.currentUser;
    if (!current || !current.providerData.some(p => p.providerId === "password")) {
      setVisible(false);
      return;
    }
    await current.reload().catch(() => {});
    const dismissedUntil = Number(readStorage(DISMISSED_KEY) || 0);
    setVisible(!auth.currentUser?.emailVerified && Date.now() > dismissedUntil);
  }, []);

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
      toast.error("You can resend the email 3 times an hour. Please try again later.");
      return;
    }
    setSending(true);
    try {
      await sendEmailVerification(current);
      writeStorage(SENDS_KEY, JSON.stringify([...sends, Date.now()]));
      toast.success(`Email sent to ${current.email}. Check your inbox (and spam folder).`);
    } catch {
      toast.error("Could not send the email right now. Please try again later.");
    } finally {
      setSending(false);
    }
  };

  const dismiss = () => {
    writeStorage(DISMISSED_KEY, String(Date.now() + 7 * 24 * HOUR));
    setVisible(false);
  };

  if (!visible) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 bg-primary/10 border-b border-primary/20 px-4 md:px-8 py-3 text-sm">
      <p className="flex-1 min-w-[200px] font-medium">Please confirm your email so you can always recover your account.</p>
      <Button onClick={resend} disabled={sending} size="sm" variant="outline" className="rounded-xl font-bold border-primary text-primary">
        {sending ? "Sending..." : "Resend email"}
      </Button>
      <Button onClick={dismiss} size="icon" variant="ghost" className="rounded-xl h-8 w-8" aria-label="Dismiss">
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
