"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function LoginPage() {
  const { signInWithGoogle, signInWithEmail, user, loading } = useAuth();
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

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
      const message = err instanceof Error ? err.message : "Google sign-in failed.";
      setError(message);
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;

    setError("");
    setSubmitting(true);
    try {
      await signInWithEmail(email, password);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === "auth/user-not-found" || code === "auth/wrong-password" || code === "auth/invalid-credential") {
        setError("Invalid email or password.");
      } else if (code === "auth/too-many-requests") {
        setError("Too many failed attempts. Please try again later.");
      } else {
        const message = err instanceof Error ? err.message : "Sign-in failed.";
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-background">
      {/* Left Column (Static Branding) */}
      <div className="hidden lg:flex flex-col justify-center items-center w-1/2 bg-white border-r border-border p-12">
        <div className="max-w-md space-y-6 text-center">
          <h1 className="text-6xl font-black tracking-tight">
            <span className="text-primary">SU</span>
            <span>per</span>
          </h1>
          <p className="text-xl font-medium text-muted-foreground">
            Extracurriculars, reimagined
          </p>
        </div>
      </div>

      {/* Right Column (Login Form) */}
      <div className="flex flex-col justify-center w-full lg:w-1/2 p-8 sm:p-12 xl:p-24">
        <div className="w-full max-w-sm mx-auto space-y-8">
          <div className="space-y-2 text-center lg:text-left">
            <h2 className="text-3xl font-bold tracking-tight">Welcome to SUper</h2>
            <p className="text-sm text-muted-foreground">
              Don&apos;t have an account?{" "}
              <Link href="/register" className="font-semibold text-primary hover:underline btn-spring inline-block">
                Get started
              </Link>
            </p>
          </div>

          <Button 
            onClick={handleGoogleLogin} 
            disabled={loading || submitting}
            className="w-full btn-spring rounded-2xl h-14 text-lg font-bold bg-primary text-primary-foreground hover:bg-primary/90"
          >
            {loading ? "Loading..." : "Continue with Google"}
          </Button>

          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-background px-2 text-muted-foreground font-bold">
                or
              </span>
            </div>
          </div>

          <form onSubmit={handleEmailLogin} className="space-y-6">
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-bold" htmlFor="email">
                  Enter your credentials
                </label>
                <Input
                  id="email"
                  placeholder="example@gmail.com"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="rounded-2xl h-12 px-6 border-border focus-visible:ring-primary"
                />
              </div>
              <div className="space-y-2">
                <PasswordInput
                  id="password"
                  placeholder="Password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="rounded-2xl h-12 px-6 border-border focus-visible:ring-primary pr-12"
                />
              </div>
            </div>

            {error && (
              <p className="text-sm font-medium text-destructive text-center">{error}</p>
            )}

            <div className="flex items-center justify-between text-sm">
              <label className="flex items-center space-x-2 cursor-pointer">
                <input type="checkbox" className="rounded border-border text-primary focus:ring-primary w-4 h-4" />
                <span className="font-medium">Remember me</span>
              </label>
              <Link href="/forgot-password" className="font-semibold text-primary hover:underline btn-spring inline-block">
                Forgot password?
              </Link>
            </div>

            <Button
              type="submit"
              disabled={submitting || !email || !password}
              className="w-full btn-spring rounded-2xl h-14 text-lg font-bold bg-foreground text-background hover:bg-foreground/90"
            >
              {submitting ? "Signing in..." : "Sign in"}
            </Button>
          </form>
          <p className="text-center text-xs text-muted-foreground">
            <Link href="/terms" className="hover:text-foreground hover:underline">Terms of Service</Link>
            {" · "}
            <Link href="/privacy" className="hover:text-foreground hover:underline">Privacy Policy</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
