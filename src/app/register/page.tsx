"use client";

import Link from "next/link";
import { useState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { AuthShell, Field, GoogleButton, OrDivider } from "@/components/auth-shell";
import { useAuth, googleSignInError } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { normalizeUsername, usernameError } from "@/lib/username";
import { errorText } from "@/lib/errors";
import { useTranslations } from "next-intl";

export default function RegisterPage() {
  const { signInWithGoogle, googleError, signUpWithEmail, user, loading } = useAuth();
  const router = useRouter();
  const t = useTranslations("register");

  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Set once this page's own sign-up succeeds: it goes to the first-day setup, not the dashboard.
  const toWelcome = useRef(false);

  // Redirect signed-in users away from registration. While this page's own sign-up is running, the
  // account exists a moment before its username is saved: wait instead of flashing /claim. If the
  // username step fails, /claim is where the student picks another one.
  useEffect(() => {
    if (loading || !user || submitting || toWelcome.current) return;
    router.push(user.username ? "/dashboard" : "/claim");
  }, [user, loading, submitting, router]);

  const handleGoogleLogin = async () => {
    try {
      setError("");
      await signInWithGoogle();
    } catch (err: unknown) {
      setError(googleSignInError(err));
    }
  };

  // A failed Google sign-in (reported by the auth provider) shows in the form's error line.
  const [shownGoogleError, setShownGoogleError] = useState<string | null>(null);
  if ((googleError || null) !== shownGoogleError) {
    setShownGoogleError(googleError || null);
    if (googleError) setError(googleError);
  }

  const handleEmailRegister = async (e: React.FormEvent) => {
    e.preventDefault();

    // Client-side validation
    const cleanUsername = normalizeUsername(username);
    const nameError = usernameError(username);
    if (nameError) {
      setError(nameError);
      return;
    }
    if (password.length < 8) {
      setError(t("passwordShort"));
      return;
    }
    if (password !== confirmPassword) {
      setError(t("passwordsDiffer"));
      return;
    }
    if (!acceptedTerms) {
      setError(t("acceptTerms"));
      return;
    }

    setError("");
    setSubmitting(true);
    try {
      await signUpWithEmail(email, password, cleanUsername);
      // A new account: the first-day setup, not the empty dashboard.
      toWelcome.current = true;
      router.push("/welcome");
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === "auth/email-already-in-use") {
        setError(t("emailTaken"));
      } else if (code === "auth/weak-password" || code === "auth/password-does-not-meet-requirements") {
        setError(t("passwordWeak"));
      } else if (code === "auth/invalid-email") {
        setError(t("emailInvalid"));
      } else {
        setError(errorText(err, t("failed")));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const passwordValid = password.length >= 8;
  const passwordsMatch = password === confirmPassword && confirmPassword.length > 0;

  return (
    <AuthShell title={t("title")} switcher="signUp">
      <GoogleButton onClick={handleGoogleLogin} disabled={loading || submitting} label={t("google")} />
      <OrDivider />

      <form onSubmit={handleEmailRegister} className="space-y-4">
        <Field label={t("username")} htmlFor="username" hint={<p className="text-xs text-muted-foreground">{t("usernameHint")}</p>}>
          <Input id="username" type="text" autoComplete="username" placeholder="alex" required value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field label={t("email")} htmlFor="email">
          <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t("password")} htmlFor="password" hint={
          <p className={`text-xs ${password.length > 0 ? (passwordValid ? "text-success" : "text-destructive") : "text-muted-foreground"}`}>{t("passwordHint")}</p>
        }>
          <PasswordInput id="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={t("confirmPassword")} htmlFor="confirmPassword" hint={
          confirmPassword.length > 0 && !passwordsMatch ? <p className="text-xs text-destructive">{t("passwordsDiffer")}</p> : null
        }>
          <PasswordInput id="confirmPassword" autoComplete="new-password" required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
        </Field>

        <label className="flex cursor-pointer items-start gap-2.5 text-sm">
          <input type="checkbox" checked={acceptedTerms} onChange={(e) => setAcceptedTerms(e.target.checked)} required className="mt-0.5 size-4 accent-primary" />
          <span>
            {t.rich("agree", {
              terms: (chunks) => <Link href="/terms" target="_blank" className="font-medium text-primary hover:underline">{chunks}</Link>,
              privacy: (chunks) => <Link href="/privacy" target="_blank" className="font-medium text-primary hover:underline">{chunks}</Link>,
            })}
          </span>
        </label>

        {error && <p role="alert" className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">{error}</p>}

        <Button size="lg" type="submit" disabled={submitting} loading={submitting} className="w-full">
          {submitting ? t("creating") : t("create")}
        </Button>
      </form>
    </AuthShell>
  );
}
