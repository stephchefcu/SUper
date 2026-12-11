"use client";

import { useEffect, useState } from "react";
import { getToken, onTokenChanged } from "firebase/app-check";
import { ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { appCheck } from "@/lib/firebase";
import { Button } from "@/components/ui/button";

// App Check (reCAPTCHA Enterprise) must vouch for the browser before Firestore, Storage and every
// callable answer. When reCAPTCHA refuses it (a VPN, an ad blocker, a browser inside another app,
// a low score), the Firebase SDK stops asking for 24 hours and the whole site silently stops
// working: sign-in does nothing, nothing saves. This says so, and "Try again" clears the SDK's
// 24-hour block (kept in IndexedDB) and reloads.
const BLOCKED = /throttle|fetch-status-error|recaptcha/i;

async function clearAppCheckBlock() {
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase("firebase-app-check-database");
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function AppCheckNotice() {
  const t = useTranslations("appCheck");
  const [blocked, setBlocked] = useState(false);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (!appCheck) return;
    const check = appCheck;
    const failed = (e: unknown) => { if (BLOCKED.test(String((e as { code?: string })?.code || e))) setBlocked(true); };
    getToken(check, false).then(() => setBlocked(false)).catch(failed);
    return onTokenChanged(check, () => setBlocked(false), failed);
  }, []);

  if (!blocked) return null;
  return (
    <div role="alert" className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-[60] mx-auto flex max-w-xl flex-col gap-3 rounded-2xl border border-destructive/30 bg-card p-4 shadow-xl sm:flex-row sm:items-center">
      <ShieldAlert className="size-6 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{t("title")}</p>
        <p className="text-sm text-muted-foreground">{t("body")}</p>
      </div>
      <Button onClick={async () => { setRetrying(true); await clearAppCheckBlock(); window.location.reload(); }} loading={retrying} className="shrink-0">
        {t("retry")}
      </Button>
    </div>
  );
}
