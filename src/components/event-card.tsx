import Link from "next/link";
import { StorageImage } from "@/components/storage-image";
import { MapPin, QrCode, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CardGoing } from "@/components/card-going";
import { categoryStyle } from "@/lib/category-style";
import { countryName } from "@/lib/countries";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";
import { formatUzs } from "@/lib/money";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EventLike = { id: string; [key: string]: any };

export function eventStart(event: EventLike): Date | null {
  return event.startDateTime?.toDate ? event.startDateTime.toDate() : null;
}

// "Thu, Oct 2 · 3:30 PM" in the viewer's locale
export function formatEventWhen(event: EventLike) {
  const d = eventStart(event);
  if (!d) return t("events.dateTba");
  const day = formatDate(d, { weekday: "short", month: "short", day: "numeric" });
  const time = formatDate(d, { hour: "numeric", minute: "2-digit" });
  return `${day} · ${time}`;
}

export function formatTime(d: Date) {
  return formatDate(d, { hour: "numeric", minute: "2-digit" });
}

// "Room 204, Main Building · Tashkent" (the city only when the address doesn't already name it)
export function eventPlace(event: EventLike) {
  if (event.locationType === "Virtual") return t("events.online");
  const address: string = event.location || "";
  const city: string = event.city || "";
  if (!address) return city ? t("events.cityTba", { city }) : t("events.locationTba");
  return city && !address.toLowerCase().includes(city.toLowerCase()) ? `${address} · ${city}` : address;
}

// "Tashkent, Uzbekistan", or "" for online events and ones saved before events had a city.
export function eventCityCountry(event: EventLike) {
  if (event.locationType === "Virtual") return "";
  return [event.city, event.country ? countryName(event.country) : ""].filter(Boolean).join(", ");
}

// In place of a photo: the category's color with one word set huge (CODE, DEBATE, BUILD…), so a
// page of events without photos still looks different card to card. Fills its positioned parent.
export function CoverArt({ category, word, color }: { category?: string; word?: string; color?: string }) {
  const style = categoryStyle(category);
  const text = (word || style.word).toUpperCase();
  return (
    <div aria-hidden className="@container absolute inset-0 overflow-hidden" style={{ background: color || style.color }}>
      {/* The word is drawn by CSS (::before), not as text: it's decoration, so contrast checks skip it */}
      <span
        data-word={text}
        className="absolute -bottom-[0.22em] -left-[0.04em] font-brand leading-none font-bold tracking-[-0.06em] whitespace-nowrap text-white/[0.17] select-none before:content-[attr(data-word)]"
        style={{ fontSize: `${Math.min(40, 122 / Math.max(3, text.length))}cqw` }}
      />
    </div>
  );
}

// A category as a small tag in its own color.
export function CategoryTag({ category }: { category: string }) {
  const color = categoryStyle(category).color;
  return (
    <span className="inline-block max-w-full truncate rounded-full px-2.5 py-1 text-xs font-semibold" style={{ color: `color-mix(in srgb, ${color} 58%, var(--foreground))`, background: `color-mix(in srgb, ${color} 14%, transparent)` }}>
      {category}
    </span>
  );
}

// Kept for older call sites: the same art, picked from the category.
export function CoverPlaceholder({ category }: { label?: string; category?: string }) {
  return <CoverArt category={category} />;
}

// White date chip on a cover: "FRI / 9".
function DateChip({ date, row = false }: { date: Date; row?: boolean }) {
  return (
    <div className={`absolute rounded-xl bg-card px-2.5 py-1.5 text-center leading-none text-foreground shadow-sm ${row ? "top-2 left-2 sm:top-3 sm:left-3" : "top-3 left-3"}`}>
      <span className="block text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
        {formatDate(date, { weekday: "short" })}
      </span>
      <span className="mt-1 block font-brand text-lg font-bold tracking-tight">{date.getDate()}</span>
    </div>
  );
}

// Date block for list rows: "OCT / 9 / FRI". Ruby for events that are yours (ticket or hosting).
export function DateBlock({ date, highlight = false }: { date: Date | null; highlight?: boolean }) {
  return (
    <div className={`w-14 shrink-0 rounded-xl py-2 text-center leading-none ${highlight ? "bg-primary text-primary-foreground" : "bg-secondary"}`}>
      {date ? (
        <>
          <span className={`block text-[10px] font-bold tracking-wider uppercase ${highlight ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
            {formatDate(date, { month: "short" })}
          </span>
          <span className="my-1 block font-brand text-xl font-bold tracking-tight">{date.getDate()}</span>
          <span className={`block text-[10px] font-bold tracking-wider uppercase ${highlight ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
            {formatDate(date, { weekday: "short" })}
          </span>
        </>
      ) : (
        <span className="block py-3 text-xs font-semibold text-muted-foreground">{t("events.tba")}</span>
      )}
    </div>
  );
}

// An event as a card: the cover (photo or category art) with the date on it, then the title and
// where. No border: the cover carries the card.
export function EventCard({ event, ticketStatus, waitlistPosition, compact = false }: {
  event: EventLike;
  ticketStatus?: string;
  waitlistPosition?: number;
  compact?: boolean;
}) {
  const virtual = event.locationType === "Virtual";
  const start = eventStart(event);
  const going = event.registeredCount || 0;
  // In lists on phones a card is a row (square picture, details beside it), so several fit on one
  // screen; from sm up, and in sideways strips (compact), it's the picture-on-top card.
  const row = !compact;
  return (
    <Link href={`/events/${event.id}`} className={`group flex min-w-0 ${compact ? "w-72 shrink-0 snap-start flex-col gap-3" : "flex-row items-center gap-3.5 sm:flex-col sm:items-stretch sm:gap-3"}`}>
      <div className={`relative overflow-hidden rounded-2xl bg-secondary ${row ? "aspect-square w-28 shrink-0 sm:aspect-[16/10] sm:w-full" : "aspect-[16/10] w-full"}`}>
        {event.coverImageUrl ? (
          <StorageImage src={event.coverImageUrl} alt="" sizes="(max-width: 768px) 100vw, 400px" className="transition-transform duration-500 group-hover:scale-[1.03]" />
        ) : (
          <CoverArt category={event.category} />
        )}
        {start && <DateChip date={start} row={row} />}
        {event.category && (
          <span className="absolute top-3 right-3 hidden max-w-[55%] truncate sm:block rounded-full bg-black/30 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-sm">
            {event.category}
          </span>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1 px-0.5">
        <h3 className="line-clamp-2 text-base leading-snug font-bold transition-colors group-hover:text-primary">{event.title}</h3>
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
          {start && <span>{formatTime(start)}</span>}
          <span className="flex min-w-0 items-center gap-1.5">
            {virtual ? <Video className="size-3.5 shrink-0" /> : <MapPin className="size-3.5 shrink-0" />}
            <span className="truncate">{eventPlace(event)}</span>
          </span>
        </p>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{event.price?.amount ? formatUzs(event.price.amount) : t("eventPage.free")}</span>
          {event.registrationType === "dropin" && <span>· {t("events.dropIn")}</span>}
          {going > 0 && <span>· {t("events.going", { count: going })}</span>}
        </p>
        <CardGoing eventId={event.id} endsAt={event.endDateTime?.toMillis?.() ?? null} className="pt-1" />
        {ticketStatus && (
          <div className="pt-1.5">
            {ticketStatus === "Waitlisted" ? (
              <Badge variant="secondary">{waitlistPosition ? t("events.waitlistPosition", { n: waitlistPosition }) : t("events.waitlisted")}</Badge>
            ) : (
              <Badge>
                <QrCode data-icon="inline-start" /> {ticketStatus === "CheckedIn" ? t("events.checkedIn") : t("events.ticketReady")}
              </Badge>
            )}
          </div>
        )}
      </div>
    </Link>
  );
}
