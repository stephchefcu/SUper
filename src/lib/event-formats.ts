// The kind of event (a workshop, a talk, a competition…), picked first in the create wizard. Each
// kind fills in what such events usually need, and the host can change any of it:
// - hours: how long it usually runs (the end time follows the start by this much);
// - registration: how people join (teams for competitions, just come for socials);
// - faq: questions attendees usually ask, added to the FAQ for the host to answer (unanswered ones
//   aren't saved);
// Kept in step with EVENT_FORMATS in functions/src/events.ts.
import type { RegistrationChoice } from "@/components/event-form-parts";

export const EVENT_FORMATS = ["meetup", "workshop", "talk", "competition", "social", "trip", "other"] as const;
export type EventFormat = (typeof EVENT_FORMATS)[number];

export const FORMAT_DEFAULTS: Record<EventFormat, { hours: number; registration: RegistrationChoice; faq: number }> = {
  meetup: { hours: 2, registration: "rsvp", faq: 0 },
  workshop: { hours: 2, registration: "rsvp", faq: 2 },
  talk: { hours: 1, registration: "rsvp", faq: 1 },
  competition: { hours: 4, registration: "team", faq: 2 },
  social: { hours: 2, registration: "dropin", faq: 0 },
  trip: { hours: 4, registration: "rsvp", faq: 2 },
  other: { hours: 1, registration: "rsvp", faq: 0 },
};

/** How long an event runs when the host hasn't set it: the kind's usual length, or an hour. */
export const HOUR = 60 * 60 * 1000;
export function defaultLength(format: string): number {
  return (FORMAT_DEFAULTS[format as EventFormat]?.hours ?? 1) * HOUR;
}

export function isEventFormat(v: unknown): v is EventFormat {
  return typeof v === "string" && (EVENT_FORMATS as readonly string[]).includes(v);
}
