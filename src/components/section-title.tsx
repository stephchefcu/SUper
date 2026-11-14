import Link from "next/link";
import { ArrowRight } from "lucide-react";

// The heading above a section of a page: title, an optional count, and an optional link on the right.
export function SectionTitle({ title, count, href, link, className = "mb-4" }: {
  title: React.ReactNode;
  count?: number;
  href?: string;
  link?: string;
  className?: string;
}) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${className}`}>
      <h2 className="font-brand text-[22px] leading-tight font-semibold text-heading">
        {title}
        {count !== undefined && <span className="ml-1.5 font-sans text-base font-medium text-muted-foreground">{count}</span>}
      </h2>
      {href && link && (
        <Link href={href} className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-primary hover:underline">
          {link} <ArrowRight className="size-3.5" />
        </Link>
      )}
    </div>
  );
}
