"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { AuthShell, Field, GoogleButton, OrDivider } from "@/components/auth-shell";
import { useAuth, googleSignInError } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { errorText } from "@/lib/errors";

export default function LoginPage() {
  const { signInWithGoogle, googleError, signInWithEmail, user, loading } = useAuth();
  const router = useRouter();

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
        router.push("/dashboard");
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

  useEffect(() => {
    if (googleError) setError(googleError);
  }, [googleError]);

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
        setError("Invalid email or password.");
      } else if (code === "auth/too-many-requests") {
        setError("Too many failed attempts. Please try again later.");
      } else {
        setError(errorText(err, "Sign-in failed. Try again."));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Welcome back"
      subtitle={<>New to SUper? <Link href="/register" className="font-semibold text-primary hover:underline">Create an account</Link></>}
    >
      <GoogleButton onClick={handleGoogleLogin} disabled={loading || submitting} />
      <OrDivider />

      <form onSubmit={handleEmailLogin} className="space-y-4">
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="password">
          <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>

        <div className="flex items-center justify-between text-sm">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-4 accent-primary" />
            Remember me
          </label>
          <Link href="/forgot-password" className="font-medium text-primary hover:underline">Forgot password?</Link>
        </div>

        {error && <p role="alert" className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">{error}</p>}

        <Button size="lg" type="submit" disabled={submitting} loading={submitting} className="w-full">
          {submitting ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </AuthShell>
  );
}
