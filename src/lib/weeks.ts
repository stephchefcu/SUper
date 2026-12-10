// Calendar weeks, Monday to Sunday (as in Uzbekistan), in the device's time zone. "This week" means
// up to Sunday night, not "the next 7 days": on a Thursday, next Tuesday is next week.

/** Midnight at the start of the Monday `weeksAhead` weeks after this week's Monday (1 = next Monday). */
export function weekStart(now: number, weeksAhead: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  const sinceMonday = (d.getDay() + 6) % 7; // Monday 0 … Sunday 6
  d.setDate(d.getDate() - sinceMonday + 7 * weeksAhead); // setDate keeps midnight across clock changes
  return d.getTime();
}

/** When this week ends: midnight at the start of next Monday. */
export const endOfThisWeek = (now: number) => weekStart(now, 1);
/** When next week ends: midnight at the start of the Monday after next. */
export const endOfNextWeek = (now: number) => weekStart(now, 2);
