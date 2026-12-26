"use client";

import { WifiOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";

// Signed in, but the profile couldn't be loaded (no connection, a server hiccup): without this the
// app would stay on its loading screen with nothing to tap. App Check's own notice covers this one
// when that's the cause.
export function AccountLoadNotice() {
  const t = useTranslations("accountLoad");
  const { loadFailed, retryLoad } = useAuth();
  if (!loadFailed) return null;
  return (
    <div role="alert" className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-[59] mx-auto flex max-w-xl flex-col gap-3 rounded-2xl border border-destructive/30 bg-card p-4 shadow-xl sm:flex-row sm:items-center">
      <WifiOff className="size-6 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{t("title")}</p>
        <p className="text-sm text-muted-foreground">{t("body")}</p>
      </div>
      <Button onClick={retryLoad} className="shrink-0">{t("retry")}</Button>
    </div>
  );
}
