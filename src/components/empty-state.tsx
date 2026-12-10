import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

type Action = { label: string } & ({ href: string } | { onClick: () => void });

// When a list has nothing in it: an icon, what will appear here, and (optionally) the one thing to do
// next, as a link or a button (e.g. opening a composer). "compact" is the smaller version for a
// section inside a page (Home's next event, Coming up).
export function EmptyState({ title, description, icon: Icon, action, compact = false }: {
  title: string;
  description: string;
  icon?: LucideIcon;
  action?: Action;
  compact?: boolean;
}) {
  const button = action && buttonVariants({ variant: compact ? "outline" : "default", size: compact ? "sm" : "default", className: compact ? "mt-3" : "mt-5" });
  return (
    <div className={`flex w-full flex-col items-center justify-center text-center ${compact ? "rounded-2xl border border-dashed border-border px-5 py-7" : "rounded-2xl bg-secondary px-6 py-14"}`}>
      {Icon && (
        <span className={`mb-3 inline-flex items-center justify-center rounded-full ${compact ? "size-10 bg-secondary" : "size-12 bg-background"} text-muted-foreground`}>
          <Icon className={compact ? "size-5" : "size-6"} aria-hidden />
        </span>
      )}
      <h2 className="font-semibold">{title}</h2>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
      {action && ("href" in action
        ? <Link href={action.href} className={button}>{action.label}</Link>
        : <button type="button" onClick={action.onClick} className={button}>{action.label}</button>)}
    </div>
  );
}
