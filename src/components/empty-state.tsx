import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

// When a list has nothing in it: what will appear here, and (optionally) the one thing to do next,
// as a link or a button (e.g. opening a composer).
export function EmptyState({ title, description, action }: {
  title: string;
  description: string;
  action?: { label: string } & ({ href: string } | { onClick: () => void });
}) {
  return (
    <div className="flex w-full flex-col items-center justify-center rounded-3xl bg-secondary px-6 py-14 text-center">
      <h3 className="font-semibold">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
      {action && ("href" in action
        ? <Link href={action.href} className={buttonVariants({ className: "mt-5" })}>{action.label}</Link>
        : <button type="button" onClick={action.onClick} className={buttonVariants({ className: "mt-5" })}>{action.label}</button>)}
    </div>
  );
}
