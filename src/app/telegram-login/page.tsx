"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { signInWithCustomToken } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { useTranslations } from "next-intl";
import { auth, functions } from "@/lib/firebase";
import { AuthShell } from "@/components/auth-shell";
import { buttonVariants } from "@/components/ui/button";
import { errorText } from "@/lib/errors";

// Telegram's login page sends the student back here with #tgAuthResult=<base64 JSON> (their Telegram
// id and Telegram's signature). signInWithTelegram checks it and returns a sign-in token for the SUper
// account that connected this Telegram.
function readTelegramResult(): Record<string, unknown> | "cancelled" | null {
  const raw = new URLSearchParams(window.location.hash.slice(1)).get("tgAuthResult");
  if (!raw) return null;
  if (raw === "false") return "cancelled";
  try {
    const b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes));
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

export default function TelegramLoginPage() {
  const t = useTranslations("telegramLogin");
  const router = useRouter();
  const [error, setError] = useState("");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const result = readTelegramResult();
    // The signature is in the address: take it out of the history right away.
    window.history.replaceState(null, "", window.location.pathname);
    (async () => {
      if (result === "cancelled") return setError(t("cancelled"));
      if (!result) return setError(t("failed"));
      try {
        const res = await httpsCallable<Record<string, unknown>, { token: string }>(functions, "signInWithTelegram")(result);
        await signInWithCustomToken(auth, res.data.token);
        router.replace("/dashboard");
      } catch (e) {
        setError(errorText(e, t("failed")));
      }
    })();
  }, [router, t]);

  return (
    <AuthShell title={error ? t("failed") : t("signingIn")}>
      {error ? (
        <div className="space-y-4">
          <p role="alert" className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">{error}</p>
          <Link href="/" className={buttonVariants({ size: "lg", className: "w-full" })}>{t("back")}</Link>
        </div>
      ) : (
        <div className="flex justify-center py-6"><span className="size-8 animate-spin rounded-full border-4 border-primary border-t-transparent" aria-hidden /></div>
      )}
    </AuthShell>
  );
}
