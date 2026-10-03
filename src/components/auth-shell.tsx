import Link from "next/link";
import { Button } from "@/components/ui/button";

// The SUper wordmark: Unbounded bold, "SU" in ruby. Text only, so it stays sharp at any size.
export const WORDMARK_CLASS = "font-brand font-bold tracking-[-0.045em]";

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`${WORDMARK_CLASS} ${className}`}>
      <span className="text-primary">SU</span>per
    </span>
  );
}

// The frame for sign-in, sign-up, password reset and username pages: a brand panel on wide
// screens, the form on the right (the wordmark sits above the form on phones).
export function AuthShell({ title, subtitle, children, footer = true }: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: boolean;
}) {
  return (
    <div className="flex min-h-screen bg-background">
      <aside className="hidden w-1/2 flex-col justify-between border-r border-border bg-secondary/60 p-12 lg:flex">
        <Link href="/"><Wordmark className="text-2xl" /></Link>
        <div className="max-w-md space-y-4">
          <p className="text-4xl leading-tight font-bold tracking-tight">Extracurriculars, reimagined.</p>
          <p className="text-lg text-muted-foreground">Find projects, join events with a QR ticket, team up on Collabs and plan your path with MindSpark.</p>
        </div>
        <p className="text-sm text-muted-foreground">
          <Link href="/terms" className="hover:text-foreground">Terms of Service</Link>
          {" · "}
          <Link href="/privacy" className="hover:text-foreground">Privacy Policy</Link>
        </p>
      </aside>

      <main className="flex w-full flex-col justify-center px-6 py-10 sm:px-12 lg:w-1/2">
        <div className="mx-auto w-full max-w-sm space-y-7">
          <Link href="/" className="inline-block lg:hidden"><Wordmark className="text-3xl" /></Link>
          <div className="space-y-1.5">
            <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
          </div>
          {children}
          {footer && (
            <p className="text-xs text-muted-foreground lg:hidden">
              <Link href="/terms" className="hover:text-foreground">Terms of Service</Link>
              {" · "}
              <Link href="/privacy" className="hover:text-foreground">Privacy Policy</Link>
            </p>
          )}
        </div>
      </main>
    </div>
  );
}

export function GoogleButton({ onClick, disabled, label = "Continue with Google" }: { onClick: () => void; disabled?: boolean; label?: string }) {
  return (
    <Button type="button" variant="outline" size="lg" onClick={onClick} disabled={disabled} className="w-full">
      <svg aria-hidden viewBox="0 0 24 24" className="size-5" data-icon="inline-start">
        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
        <path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.78.43 3.45 1.18 4.94l3.66-2.84z" />
        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
      </svg>
      {label}
    </Button>
  );
}

export function OrDivider() {
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      or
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
