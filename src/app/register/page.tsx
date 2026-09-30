"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "next/navigation";
import { normalizeUsername, usernameError } from "@/lib/username";

export default function RegisterPage() {
  const { signInWithGoogle, signUpWithEmail, user, loading } = useAuth();
  const router = useRouter();

  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Redirect authenticated users away from registration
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
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (!acceptedTerms) {
      setError("Please accept the Terms of Service and Privacy Policy.");
      return;
    }

    setError("");
    setSubmitting(true);
    try {
      await signUpWithEmail(email, password, cleanUsername);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === "auth/email-already-in-use") {
        setError("An account with this email already exists.");
      } else if (code === "auth/weak-password") {
        setError("Password is too weak. Use at least 8 characters.");
      } else if (code === "auth/invalid-email") {
        setError("Please enter a valid email address.");
      } else {
        const message = err instanceof Error ? err.message : "Registration failed.";
        setError(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const passwordValid = password.length >= 8;
  const passwordsMatch = password === confirmPassword && confirmPassword.length > 0;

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

      {/* Right Column (Registration Form) */}
      <div className="flex flex-col justify-center w-full lg:w-1/2 p-8 sm:p-12 xl:p-24">
        <div className="w-full max-w-sm mx-auto space-y-8">
          <div className="space-y-2 text-center lg:text-left">
            <h2 className="text-3xl font-bold tracking-tight">Create an account</h2>
            <p className="text-sm text-muted-foreground">
              Already have an account?{" "}
              <Link href="/" className="font-semibold text-primary hover:underline btn-spring inline-block">
                Sign in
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

          <form onSubmit={handleEmailRegister} className="space-y-4">
            <div className="space-y-2">
              <Input
                id="username"
                placeholder="Username"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="rounded-2xl h-12 px-6 border-border focus-visible:ring-primary"
              />
            </div>
            <div className="space-y-2">
              <Input
                id="email"
                placeholder="Email Address"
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
              <p className={`text-xs pl-4 ${password.length > 0 ? (passwordValid ? "text-green-600" : "text-destructive") : "text-muted-foreground"}`}>
                Must be at least 8 characters.
              </p>
            </div>
            <div className="space-y-2">
              <PasswordInput
                id="confirmPassword"
                placeholder="Confirm Password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="rounded-2xl h-12 px-6 border-border focus-visible:ring-primary pr-12"
              />
              {confirmPassword.length > 0 && !passwordsMatch && (
                <p className="text-xs pl-4 text-destructive">Passwords do not match.</p>
              )}
            </div>

            <label className="flex items-start gap-3 text-sm font-medium text-left cursor-pointer">
              <input type="checkbox" checked={acceptedTerms} onChange={(e) => setAcceptedTerms(e.target.checked)} required className="mt-0.5 h-4 w-4 accent-[#8A0029]" />
              <span>
                I agree to the{" "}
                <Link href="/terms" target="_blank" className="text-primary font-bold hover:underline">Terms of Service</Link> and{" "}
                <Link href="/privacy" target="_blank" className="text-primary font-bold hover:underline">Privacy Policy</Link>
              </span>
            </label>

            {error && (
              <p className="text-sm font-medium text-destructive text-center">{error}</p>
            )}

            <Button
              type="submit"
              disabled={submitting || !username || !email || !password || !confirmPassword || !acceptedTerms}
              className="w-full btn-spring rounded-2xl h-14 text-lg font-bold bg-foreground text-background hover:bg-foreground/90 mt-4"
            >
              {submitting ? "Creating account..." : "Sign up"}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
