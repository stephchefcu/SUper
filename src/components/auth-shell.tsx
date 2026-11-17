"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { LanguageSwitcher } from "@/components/language-switcher";

// The SUper logo: the Student Union pinwheel on a Seal Red tile, then "SUper" in EB Garamond
// (navy by day, light at night; pass a text color to put it on a navy or red block).
export const WORDMARK_CLASS = "font-brand font-semibold";

export function LogoTile({ className = "size-9" }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a small static SVG; next/image adds nothing here
  return <img src="/brand/tile.svg" alt="" aria-hidden className={`block shrink-0 ${className}`} />;
}

export function Wordmark({ className = "", tile = true, color = "text-heading" }: { className?: string; tile?: boolean; color?: string }) {
  return (
    <span className={`inline-flex items-center gap-[0.28em] leading-none ${className}`}>
      {tile && <LogoTile className="size-[1.15em]" />}
      <span className={`${WORDMARK_CLASS} ${color}`}>SUper</span>
    </span>
  );
}

// The pinwheel supergraphic, faint, on navy blocks (sign-in panel, profile header).
export function Pinwheel({ className = "" }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- decorative static SVG
  return <img src="/brand/pinwheel-mark.svg" alt="" aria-hidden className={`pointer-events-none absolute select-none ${className}`} />;
}

// What SUper is for, as three small covers on the brand panel.
// The big words on the covers stay English: they're part of the artwork.
const PREVIEW = [
  { key: "projects", word: "BUILD", color: "#1B6468", tilt: "-rotate-[4deg]" },
  { key: "events", word: "JOIN", color: "#A6172B", tilt: "translate-y-3 rotate-[2deg]" },
  { key: "people", word: "MEET", color: "#34489E", tilt: "-rotate-1" },
] as const;

// The frame for sign-in, sign-up, password reset and username pages: a navy brand panel with the
// pinwheel on wide screens, the form on the right; on phones a short navy header sits above the form. Sign-in and
// sign-up show a two-way switch at the top, so a newcomer sees "Create account" as plainly as
// "Sign in".
export function AuthShell({ title, subtitle, children, footer = true, switcher }: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: boolean;
  switcher?: "signIn" | "signUp";
}) {
  const t = useTranslations("authShell");
  return (
    <div className="flex min-h-screen bg-background">
      <aside className="relative isolate hidden w-[43%] max-w-[620px] shrink-0 flex-col justify-between overflow-hidden bg-navy p-14 text-navy-foreground lg:flex">
        <Pinwheel className="-right-56 top-1/2 -z-10 w-[480px] -translate-y-1/2" />
        <Link href="/" aria-label={t("homeAria")} className="self-start">
          <Wordmark className="text-[44px]" color="text-white" />
        </Link>
        <div className="max-w-md space-y-4">
          <p className={`text-5xl leading-none xl:text-6xl ${WORDMARK_CLASS}`}>{t("tagline")}</p>
          <p className="text-lg leading-relaxed text-[#E1E6EE]">{t("pitch")}</p>
          <div aria-hidden className="flex gap-3 pt-6">
            {PREVIEW.map((p) => (
              <div key={p.key} className={`w-36 rounded-2xl bg-card p-2 text-foreground shadow-xl shadow-black/20 ${p.tilt}`}>
                <div className="@container relative aspect-[16/10] overflow-hidden rounded-xl" style={{ background: p.color }}>
                  <span className={`absolute -bottom-[0.22em] -left-[0.04em] text-[26cqw] leading-none text-white/40 ${WORDMARK_CLASS}`}>{p.word}</span>
                </div>
                <p className="mt-2 px-1 text-sm leading-tight font-bold">{t(`preview.${p.key}.label`)}</p>
                <p className="mb-1 px-1 text-xs text-foreground/70">{t(`preview.${p.key}.note`)}</p>
              </div>
            ))}
          </div>
        </div>
        <p className="text-sm text-white/70">
          <Link href="/terms" className="hover:text-white">{t("terms")}</Link>
          {" · "}
          <Link href="/privacy" className="hover:text-white">{t("privacy")}</Link>
        </p>
      </aside>

      <main className="flex w-full flex-col bg-card lg:flex-1 lg:justify-center">
        {/* Phones: the brand in a short navy header */}
        <div className="relative isolate overflow-hidden bg-navy px-6 pt-8 pb-7 text-navy-foreground sm:px-12 lg:hidden">
          <Pinwheel className="-right-16 -top-10 -z-10 w-56" />
          <Link href="/" aria-label={t("homeAria")}><Wordmark className="text-4xl" color="text-white" /></Link>
          <p className={`mt-3 text-2xl leading-tight ${WORDMARK_CLASS}`}>{t("tagline")}</p>
        </div>
        <div className="mx-auto w-full max-w-sm space-y-7 px-6 py-10 sm:px-0">
          <LanguageSwitcher variant="inline" />
          {switcher && (
            <nav aria-label={t("switchAria")} className="grid grid-cols-2 gap-1 rounded-xl bg-secondary p-1 text-sm font-semibold">
              {([["signIn", "/"], ["signUp", "/register"]] as const).map(([key, href]) => (
                <Link key={key} href={href} aria-current={switcher === key ? "page" : undefined}
                  className={`rounded-lg py-2 text-center transition-colors ${switcher === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                  {t(`switch.${key}`)}
                </Link>
              ))}
            </nav>
          )}
          <div className="space-y-1.5">
            <h1 className={`text-4xl leading-tight text-heading ${WORDMARK_CLASS}`}>{title}</h1>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
          </div>
          {children}
          {footer && (
            <p className="text-xs text-muted-foreground lg:hidden">
              <Link href="/terms" className="hover:text-foreground">{t("terms")}</Link>
              {" · "}
              <Link href="/privacy" className="hover:text-foreground">{t("privacy")}</Link>
            </p>
          )}
        </div>
      </main>
    </div>
  );
}

export function GoogleButton({ onClick, disabled, label }: { onClick: () => void; disabled?: boolean; label?: string }) {
  const t = useTranslations("authShell");
  return (
    <Button type="button" variant="outline" size="lg" onClick={onClick} disabled={disabled} className="w-full">
      <svg aria-hidden viewBox="0 0 24 24" className="size-5" data-icon="inline-start">
        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
        <path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.78.43 3.45 1.18 4.94l3.66-2.84z" />
        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
      </svg>
      {label || t("google")}
    </Button>
  );
}

// Sign in with Telegram (accounts that connected Telegram): Telegram's paper plane on its blue.
export function TelegramButton({ onClick, disabled, label }: { onClick: () => void; disabled?: boolean; label: string }) {
  return (
    <Button type="button" variant="outline" size="lg" onClick={onClick} disabled={disabled} className="w-full">
      <svg aria-hidden viewBox="0 0 24 24" className="size-5" data-icon="inline-start">
        <circle cx="12" cy="12" r="12" fill="#2AABEE" />
        <path fill="#fff" d="M5.4 11.8 16.9 7.4c.5-.2 1 .1.8 1l-1.9 9.2c-.1.6-.5.8-1.1.5l-2.9-2.2-1.4 1.4c-.2.2-.3.3-.6.3l.2-3 5.4-4.9c.2-.2 0-.3-.3-.1l-6.7 4.2-2.9-.9c-.6-.2-.6-.6.1-.9z" />
      </svg>
      {label}
    </Button>
  );
}

export function OrDivider() {
  const t = useTranslations("authShell");
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      {t("or")}
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

export function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">{label}</label>
      {children}
      {hint}
    </div>
  );
}
