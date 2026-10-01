"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/components/auth-provider";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { normalizeUsername, usernameError } from "@/lib/username";
import Link from "next/link";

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
      window.location.href = "/dashboard";
    } catch (err: any) {
      setError(err.message || "Failed to claim username");
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md space-y-8 bg-white p-8 sm:p-12 rounded-[40px] border border-border text-center">
        <div>
          <h1 className="text-3xl font-black tracking-tight mb-2">Welcome to SUper!</h1>
          <p className="text-muted-foreground font-medium">Let&apos;s set up your profile.</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2 text-left">
            <label className="text-sm font-bold block" htmlFor="username">
              Claim your unique username
            </label>
            <div className="relative">
              <span className="absolute left-6 top-1/2 -translate-y-1/2 text-muted-foreground font-bold">@</span>
              <Input
                id="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="yourname"
                type="text"
                required
                className="rounded-2xl h-14 pl-10 pr-6 border-border focus-visible:ring-primary font-bold text-lg"
              />
            </div>
            {error && <p className="text-xs text-destructive font-bold pl-4">{error}</p>}
            <p className="text-xs text-muted-foreground font-medium pl-4">
              This will be your shareable URL: super.satashkent.uz/@yourname
            </p>
          </div>

          <label className="flex items-start gap-3 text-sm font-medium text-left cursor-pointer">
            <input type="checkbox" checked={acceptedTerms} onChange={(e) => setAcceptedTerms(e.target.checked)} required className="mt-0.5 h-4 w-4 accent-[#8A0029]" />
            <span>
              I agree to the{" "}
              <Link href="/terms" target="_blank" className="text-primary font-bold hover:underline">Terms of Service</Link> and{" "}
              <Link href="/privacy" target="_blank" className="text-primary font-bold hover:underline">Privacy Policy</Link>
            </span>
          </label>

          <Button type="submit" disabled={loading || !username || !acceptedTerms} className="w-full btn-spring rounded-2xl h-14 text-lg font-bold bg-primary text-primary-foreground hover:bg-primary/90">
            {loading ? "Claiming..." : "Continue to Dashboard"}
          </Button>
        </form>
      </div>
    </div>
  );
}
