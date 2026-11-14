import Link from "next/link";
import { ChevronLeft } from "lucide-react";

// Page titles: EB Garamond, the wordmark's font. TITLE_FONT alone for titles on a navy or red block;
// TITLE_CLASS adds the heading color (navy by day, light at night).
export const TITLE_FONT = "font-brand font-semibold tracking-[-0.01em] text-balance";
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
