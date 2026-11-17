"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { AuthShell, Field, GoogleButton, OrDivider, TelegramButton } from "@/components/auth-shell";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { useAuth, googleSignInError } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { errorText } from "@/lib/errors";
import { useTranslations } from "next-intl";

/**
 * ?next=/events/abc: a path inside SUper only (never another site). Checked the way the browser will
 * read it: "/\t/evil.example" looks like a path but resolves to evil.example (tabs and newlines are
 * dropped), so the resolved address must stay on this site.
 */
function safeNext() {
  if (typeof window === "undefined") return "";
  const next = new URLSearchParams(window.location.search).get("next") || "";
  if (!next.startsWith("/")) return "";
  try {
    const url = new URL(next, window.location.origin);
    return url.origin === window.location.origin ? url.pathname + url.search + url.hash : "";
  } catch {
    return "";
  }
}

export default function LoginPage() {
  const { signInWithGoogle, googleError, signInWithEmail, user, loading } = useAuth();
  const router = useRouter();
  const t = useTranslations("login");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [remember, setRemember] = useState(true);

  useEffect(() => {
    if (!loading && user) {
      if (!user.username) {
        router.push("/claim");
      } else {
        // Back to the page that sent them here (an event link, the door QR), else Home.
        router.push(safeNext() || "/dashboard");
      }
    }
  }, [user, loading, router]);

  const handleGoogleLogin = async () => {
    try {
      setError("");
      await signInWithGoogle();
    } catch (err: unknown) {
      setError(googleSignInError(err));
    }
  };

  // Telegram's own login page, for the bot's domain; it comes back to /telegram-login.
  const [telegramBusy, setTelegramBusy] = useState(false);
  const handleTelegramLogin = async () => {
    setError("");
    setTelegramBusy(true);
    try {
      const res = await httpsCallable<object, { url: string }>(functions, "getTelegramLoginUrl")({});
      window.location.href = res.data.url;
    } catch (err) {
      setError(errorText(err, t("failed")));
      setTelegramBusy(false);
    }
  };

  // A failed Google sign-in (reported by the auth provider) shows in the form's error line.
  const [shownGoogleError, setShownGoogleError] = useState<string | null>(null);
  if ((googleError || null) !== shownGoogleError) {
    setShownGoogleError(googleError || null);
    if (googleError) setError(googleError);
  }

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;

    setError("");
    setSubmitting(true);
    try {
      await signInWithEmail(email, password, remember);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === "auth/user-not-found" || code === "auth/wrong-password" || code === "auth/invalid-credential") {
        setError(t("invalid"));
      } else if (code === "auth/too-many-requests") {
        setError(t("tooMany"));
      } else {
        setError(errorText(err, t("failed")));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell title={t("title")} switcher="signIn">
      <div className="space-y-2.5">
        <GoogleButton onClick={handleGoogleLogin} disabled={loading || submitting || telegramBusy} />
        <TelegramButton onClick={handleTelegramLogin} disabled={loading || submitting || telegramBusy} label={t("telegram")} />
        <p className="text-center text-xs text-muted-foreground">{t("telegramHint")}</p>
      </div>
      <OrDivider />

      <form onSubmit={handleEmailLogin} className="space-y-4">
        <Field label={t("email")} htmlFor="email">
          <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t("password")} htmlFor="password">
          <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>

        <div className="flex items-center justify-between text-sm">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-4 accent-primary" />
            {t("remember")}
          </label>
          <Link href="/forgot-password" className="font-medium text-primary hover:underline">{t("forgot")}</Link>
        </div>

        {error && <p role="alert" className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">{error}</p>}

        <Button size="lg" type="submit" disabled={submitting} loading={submitting} className="w-full">
          {submitting ? t("signingIn") : t("signIn")}
        </Button>
      </form>
    </AuthShell>
  );
}
