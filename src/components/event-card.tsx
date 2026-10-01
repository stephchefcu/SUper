import Link from "next/link";
import { StorageImage } from "@/components/storage-image";
import { Calendar as CalendarIcon, MapPin, QrCode, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EventLike = { id: string; [key: string]: any };

export function eventStart(event: EventLike): Date | null {
  return event.startDateTime?.toDate ? event.startDateTime.toDate() : null;
}

// "Thu, Oct 2 · 3:30 PM" in the viewer's locale
export function formatEventWhen(event: EventLike) {
  const d = eventStart(event);
  if (!d) return "Date to be announced";
  const day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${day} · ${time}`;
}

export function eventPlace(event: EventLike) {
  return event.locationType === "Virtual" ? "Online" : event.location || "Location to be announced";
}

// Shown where an event or project has no cover image: a soft brand tint with the first letter.
export function CoverPlaceholder({ label }: { label?: string }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-linear-to-br from-primary/15 via-primary/5 to-secondary">
      <span className="text-4xl font-bold text-primary/30 select-none">{(label || "S").trim().charAt(0).toUpperCase()}</span>
    </div>
  );
}

export function EventCard({ event, ticketStatus, waitlistPosition, compact = false }: {
  event: EventLike;
  ticketStatus?: string;
  waitlistPosition?: number;
  compact?: boolean;
}) {
  const virtual = event.locationType === "Virtual";
  return (
    <Link
      href={`/events/${event.id}`}
      className={`group flex h-full flex-col rounded-2xl border border-border bg-card p-3 transition-colors hover:border-foreground/20 hover:shadow-sm ${compact ? "w-72 shrink-0 snap-start" : ""}`}
    >
      <div className={`relative w-full overflow-hidden rounded-xl bg-secondary ${compact ? "h-32" : "h-40"}`}>
        {event.coverImageUrl ? (
          <StorageImage src={event.coverImageUrl} alt="" sizes="(max-width: 768px) 100vw, 400px" className="transition-transform duration-500 group-hover:scale-[1.03]" />
        ) : (
          <CoverPlaceholder label={event.title} />
        )}
        {event.category && (
          <span className="absolute top-2.5 left-2.5 max-w-[80%] truncate rounded-full bg-background/90 px-2.5 py-1 text-xs font-semibold text-foreground backdrop-blur-xs">
            {event.category}
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1.5 px-1.5 pt-3 pb-1">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-primary">
          <CalendarIcon className="size-4 shrink-0" />
          {formatEventWhen(event)}
        </p>
        <h3 className="line-clamp-2 text-lg leading-snug font-bold transition-colors group-hover:text-primary">{event.title}</h3>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          {virtual ? <Video className="size-4 shrink-0" /> : <MapPin className="size-4 shrink-0" />}
          <span className="truncate">{eventPlace(event)}</span>
        </p>
      </div>

      {ticketStatus && (
        <div className="mx-1.5 mt-3 border-t border-border pt-3 pb-1">
          {ticketStatus === "Waitlisted" ? (
            <Badge variant="secondary">{waitlistPosition ? `Waitlist #${waitlistPosition}` : "Waitlisted"}</Badge>
          ) : (
            <Badge>
              <QrCode data-icon="inline-start" /> {ticketStatus === "CheckedIn" ? "Checked in" : "Ticket ready"}
            </Badge>
          )}
        </div>
      )}
    </Link>
  );
}
