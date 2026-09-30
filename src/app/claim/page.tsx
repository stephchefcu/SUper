"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/components/auth-provider";
import { useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { normalizeUsername, usernameError } from "@/lib/username";

export default function ClaimUsernamePage() {
  const { user, reloadUser } = useAuth();
  const [username, setUsername] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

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
      await claimUsernameCallable({ username: normalizeUsername(username) });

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

          <Button type="submit" disabled={loading || !username} className="w-full btn-spring rounded-2xl h-14 text-lg font-bold bg-primary text-primary-foreground hover:bg-primary/90">
            {loading ? "Claiming..." : "Continue to Dashboard"}
          </Button>
        </form>
      </div>
    </div>
  );
}
