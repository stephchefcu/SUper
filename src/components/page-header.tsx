import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { LogoTile } from "@/components/auth-shell";

// Page titles, in the wordmark's font (Unbounded). TITLE_FONT alone for titles on a ruby block;
// TITLE_CLASS adds the heading color.
export const TITLE_FONT = "font-brand font-bold tracking-[-0.035em] text-balance";
export const TITLE_CLASS = `${TITLE_FONT} text-heading`;

// The one page title block used across the app: title, optional one-line description, actions on the right.
export function PageHeader({ title, description, actions, className = "" }: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between ${className}`}>
      <div className="min-w-0">
        <h1 className={`text-[28px] leading-tight md:text-4xl ${TITLE_CLASS}`}>{title}</h1>
        {description && <p className="mt-1.5 text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// A page with a narrow column on the right, as on Home: the page, then things worth seeing beside it
// (coming up, people you may know, what's on this page). On phones the column comes after the page.
// It stays in view while the page scrolls, so the column doesn't end in blank space.
export function WithSideColumn({ children, side, className = "space-y-6", sideClassName = "" }: {
  children: React.ReactNode; side: React.ReactNode; className?: string; sideClassName?: string;
}) {
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className={`min-w-0 ${className}`}>{children}</div>
      <aside className={`min-w-0 ${sideClassName}`}><div className="space-y-10 lg:sticky lg:top-8">{side}</div></aside>
    </div>
  );
}

// "← Back to Events" above detail pages.
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
      <ChevronLeft className="size-4" />
      {label}
    </Link>
  );
}

// Centered placeholder while a page's data loads, or when it can't be found.
export function PageMessage({ children }: { children: React.ReactNode }) {
  return <div className="py-24 text-center text-muted-foreground">{children}</div>;
}

// A link that leads nowhere (a removed event, an old club link, a page that never existed): the logo,
// one line saying so in the heading font, and a way back.
export function MissingPage({ title, body, href, label }: { title: React.ReactNode; body?: React.ReactNode; href: string; label: string }) {
  return (
    <div className="flex flex-col items-center px-4 py-20 text-center">
      <LogoTile className="size-12" />
      <p className={`mt-6 max-w-md text-2xl leading-snug ${TITLE_CLASS}`}>{title}</p>
      {body && <p className="mt-2 max-w-sm text-muted-foreground">{body}</p>}
      <Link href={href} className={buttonVariants({ className: "mt-7" })}>{label}</Link>
    </div>
  );
}
