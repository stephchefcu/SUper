"use client";

// "Share" for a club or a profile: one button that opens Share in Telegram and Copy link (events
// have the same two as buttons of their own, ShareButtons in event-more).
import { useState } from "react";
import { Check, Copy, Send, Share2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { t } from "@/i18n/translate";

/** path: the page to share ("/clubs/abc", "/@aziz"); className styles the button (e.g. on ruby). */
export function ShareMenu({ path, title, className }: { path: string; title: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const link = typeof window === "undefined" ? path : `${window.location.origin}${path}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* blocked */ }
  };
  return (
    <Popover>
      <PopoverTrigger render={
        <Button variant="outline" className={className}><Share2 data-icon="inline-start" /> {t("profile.share")}</Button>
      } />
      <PopoverContent align="end" className="w-56 space-y-1 p-1.5">
        <a className={buttonVariants({ variant: "ghost", className: "w-full justify-start" })} target="_blank" rel="noreferrer"
          href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(title)}`}>
          <Send data-icon="inline-start" /> {t("wizard.shareTelegram")}
        </a>
        <Button variant="ghost" className="w-full justify-start" onClick={copy}>
          {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />} {copied ? t("wizard.copied") : t("eventMore.copyLink")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
