"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthShell, Field } from "@/components/auth-shell";
import { useAuth } from "@/components/auth-provider";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { normalizeUsername, usernameError } from "@/lib/username";
import Link from "next/link";
import { errorText } from "@/lib/errors";

export default function ClaimUsernamePage() {
  const { user, reloadUser, gateState, loading: authLoading } = useAuth();
  const router = useRouter();

  // Email sign-up claims the username right after creating the account, but the auth listener can
  // land here first. Anyone who already has a username (or isn't signed in) moves on.
  useEffect(() => {
    if (authLoading) return;
    if (gateState === "unauthenticated") router.replace("/");
    else if (gateState !== "loading" && gateState !== "needs_username") router.replace("/dashboard");
  }, [gateState, authLoading, router]);
  const [username, setUsername] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [host, setHost] = useState("");
  useEffect(() => setHost(window.location.host), []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const nameError = usernameError(username);
    if (nameError) {
      setError(nameError);
      return;
    }
    setLoading(true);
    setError("");

    try {
      const claimUsernameCallable = httpsCallable(functions, 'claimUsername');
      await claimUsernameCallable({ username: normalizeUsername(username), acceptTerms: acceptedTerms });

      // Reload user to get the newly claimed username and transition out of the needs_username gate state
      await reloadUser();
      // A new account: the first-day setup (what you're into, a few projects to follow).
      window.location.href = "/welcome";
    } catch (err) {
      setError(errorText(err, "Failed to claim username"));
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Pick your username" subtitle="It's your public handle on SUper and the link to your profile.">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Username" htmlFor="username" hint={
          error
            ? <p className="text-xs text-destructive">{error}</p>
            : <p className="text-xs text-muted-foreground">Your profile link: {host || "super"}/@{username.trim().replace(/^@/, "") || "yourname"}</p>
        }>
          <div className="relative">
            <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground">@</span>
            <Input id="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="yourname" type="text" autoComplete="username" required className="pl-8" />
          </div>
        </Field>

        <label className="flex cursor-pointer items-start gap-2.5 text-sm">
          <input type="checkbox" checked={acceptedTerms} onChange={(e) => setAcceptedTerms(e.target.checked)} required className="mt-0.5 size-4 accent-primary" />
          <span>
            I agree to the <Link href="/terms" target="_blank" className="font-medium text-primary hover:underline">Terms of Service</Link> and{" "}
            <Link href="/privacy" target="_blank" className="font-medium text-primary hover:underline">Privacy Policy</Link>
          </span>
        </label>

        <Button size="lg" type="submit" disabled={loading} loading={loading} className="w-full">
          {loading ? "Saving…" : "Continue"}
        </Button>
      </form>
    </AuthShell>
  );
}
