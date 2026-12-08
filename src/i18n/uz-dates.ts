// Uzbek (Latin) dates written out by hand, for browsers without Uzbek date names. The forms follow the
// standard (CLDR) Uzbek ones: "Chor, 9-dek", "9-dekabr, 2026", "07:05". tests/lib.test.mjs checks them
// against Node's built-in Uzbek data.

const MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
const MONTHS_SHORT = ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avg", "sen", "okt", "noy", "dek"];
const DAYS = ["yakshanba", "dushanba", "seshanba", "chorshanba", "payshanba", "juma", "shanba"];
const DAYS_SHORT = ["Yak", "Dush", "Sesh", "Chor", "Pay", "Jum", "Shan"];
const EN_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pad = (n: number) => String(n).padStart(2, "0");

// The date's fields in the requested time zone (the device's when none is given).
function fields(d: Date, timeZone?: string) {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "numeric", day: "numeric", weekday: "short", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23",
  }).formatToParts(d)) p[x.type] = x.value;
  return {
    year: Number(p.year), month: Number(p.month) - 1, day: Number(p.day), weekday: EN_DAYS.indexOf(p.weekday),
    hour: Number(p.hour) % 24, minute: Number(p.minute), second: Number(p.second),
  };
}

export function formatUzbekDate(d: Date, o: Intl.DateTimeFormatOptions): string {
  const f = fields(d, o.timeZone);
  let { weekday, day, month, year, hour, minute, second } = o;
  if (o.dateStyle) {
    day = "numeric"; year = "numeric";
    month = o.dateStyle === "short" ? "2-digit" : o.dateStyle === "medium" ? "short" : "long";
    if (o.dateStyle === "full") weekday = "long";
  }
  if (o.timeStyle) {
    hour = "2-digit"; minute = "2-digit";
    if (o.timeStyle !== "short") second = "2-digit";
  }

  const out: string[] = [];
  if (weekday) out.push(weekday === "long" ? DAYS[f.weekday] : weekday === "short" ? DAYS_SHORT[f.weekday] : DAYS_SHORT[f.weekday].charAt(0));
  if (month === "numeric" || month === "2-digit") {
    // 09.12.2026
    const parts = [day && pad(f.day), pad(f.month + 1), year && (year === "2-digit" ? pad(f.year % 100) : String(f.year))].filter(Boolean);
    out.push(parts.join("."));
  } else {
    const name = month === "long" ? MONTHS[f.month] : month ? MONTHS_SHORT[f.month] : "";
    const dayStr = day === "2-digit" ? pad(f.day) : String(f.day);
    if (day && name) out.push(`${dayStr}-${name}`);
    else if (name) out.push(year || weekday ? name : cap(name)); // a month on its own is capitalised: "Dekabr"
    else if (day) out.push(dayStr);
    if (year) out.push(year === "2-digit" ? pad(f.year % 100) : String(f.year));
  }
  if (hour || minute) {
    const h = hour === "2-digit" ? pad(f.hour) : String(f.hour);
    out.push([h, pad(f.minute), ...(second ? [pad(f.second)] : [])].join(":"));
  }
  return out.join(", ");
}
