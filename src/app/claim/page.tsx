"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthShell, Field } from "@/components/auth-shell";
import { useAuth } from "@/components/auth-provider";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { normalizeUsername, usernameError } from "@/lib/username";
import Link from "next/link";
import { errorText } from "@/lib/errors";
import { useTranslations } from "next-intl";

const noSubscribe = () => () => {};

export default function ClaimUsernamePage() {
  const { user, reloadUser, gateState, loading: authLoading } = useAuth();
  const router = useRouter();
  const t = useTranslations("claim");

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
  // This site's address, for the profile link preview (empty while rendering on the server).
  const host = useSyncExternalStore(noSubscribe, () => window.location.host, () => "");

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
      // A full load, so every part of the app starts with the new account (and Back skips this page).
      window.location.replace("/welcome");
    } catch (err) {
      setError(errorText(err, t("failed")));
      setLoading(false);
    }
  };

  return (
    <AuthShell title={t("title")} subtitle={t("subtitle")}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label={t("username")} htmlFor="username" hint={
          error
            ? <p className="text-xs text-destructive">{error}</p>
            : <p className="text-xs text-muted-foreground">{t("link", { link: `${host || "super"}/@${username.trim().replace(/^@/, "") || "yourname"}` })}</p>
        }>
          <div className="relative">
            <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground">@</span>
            <Input id="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="yourname" type="text" autoComplete="username" required className="pl-8" />
          </div>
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

        <Button size="lg" type="submit" disabled={loading} loading={loading} className="w-full">
          {loading ? t("saving") : t("continue")}
        </Button>
      </form>
    </AuthShell>
  );
}
