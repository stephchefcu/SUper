import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";

// Server-computed profile completion (Progressive Onboarding). 60% is the Collab gate.
export function ProfileCompletionCard({ score, href, onAction }: { score: number; href?: string; onAction?: () => void }) {
  if (score >= 100) return null;
  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-center">
      <div className="flex-1 space-y-2">
        <div className="flex items-baseline justify-between gap-4">
          <p className="font-semibold">Complete your profile</p>
          <span className="text-sm font-semibold text-primary">{score}%</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={score} aria-valuemin={0} aria-valuemax={100} aria-label="Profile completion">
          <div className="h-full rounded-full bg-primary transition-all duration-700" style={{ width: `${score}%` }} />
        </div>
        <p className="text-sm text-muted-foreground">{score >= 60 ? "You can apply to “Looking for” posts." : "Reach 60% to apply to “Looking for” posts."}</p>
      </div>
      {href ? (
        <Link href={href} className={buttonVariants({ variant: "outline", className: "shrink-0" })}>Add details</Link>
      ) : (
        <Button variant="outline" className="shrink-0" onClick={onAction}>Add details</Button>
      )}
    </div>
  );
}
