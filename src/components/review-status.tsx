import Link from "next/link";
import { Clock, MessageSquareWarning, XCircle } from "lucide-react";

// Where a project stands in the Approvals Inbox, shown to its Leaders (nothing once it's approved).
export function ReviewStatus({ status, rejectionReason, changesNote, editHref }: {
  status?: string;
  rejectionReason?: string;
  changesNote?: string;
  /** Where the Leader fixes it (omit when already there). */
  editHref?: string;
}) {
  if (status !== "Pending" && status !== "Rejected") return null;
  const fix = editHref ? <Link href={editHref} className="font-semibold underline underline-offset-2">Edit and resubmit</Link> : null;

  if (status === "Rejected") {
    return (
      <div role="status" className="flex gap-3 rounded-2xl border border-destructive/25 bg-destructive/5 p-4 text-sm">
        <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
        <p>
          <span className="font-semibold text-destructive">Not approved.</span>{" "}
          {rejectionReason ? <>Reason: {rejectionReason}. </> : null}
          {fix ?? "Edit the details below and save to send it back for review."}
        </p>
      </div>
    );
  }
  if (changesNote) {
    return (
      <div role="status" className="flex gap-3 rounded-2xl border border-primary/25 bg-primary/5 p-4 text-sm">
        <MessageSquareWarning className="mt-0.5 size-4 shrink-0 text-primary" />
        <p>
          <span className="font-semibold text-primary">Changes requested:</span> {changesNote}{" "}
          {fix ?? "Update the details below; it stays in the review queue."}
        </p>
      </div>
    );
  }
  return (
    <div role="status" className="flex gap-3 rounded-2xl border border-border bg-secondary p-4 text-sm text-muted-foreground">
      <Clock className="mt-0.5 size-4 shrink-0" />
      <p><span className="font-semibold text-foreground">Waiting for review.</span> The SUper team checks every new project before it goes public.</p>
    </div>
  );
}
