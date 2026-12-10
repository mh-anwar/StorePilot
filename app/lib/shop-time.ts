// Dates in the shop's own time zone. Shopify gives each store an IANA zone
// (shop.ianaTimezone), saved on Shop.timezone. Deadlines and other instants
// stay UTC everywhere; only what a merchant or a bank reads is formatted in
// the shop's zone. No zone (or an unknown one) means UTC, which is what every
// date showed before. Pure and client-safe.

export const DEFAULT_ZONE = "UTC";

type When = Date | string | number | null | undefined;

/** True for a zone name Intl understands ("America/Toronto", "UTC"). */
export function isValidZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || !zone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone.trim() });
    return true;
  } catch {
    return false;
  }
}

/** A zone worth saving on Shop.timezone, or null. */
export function cleanZone(zone: unknown): string | null {
  return isValidZone(zone) ? zone.trim() : null;
}

/** The zone to format a shop's dates in. Falls back to UTC. */
export function shopZone(shop: { timezone?: string | null } | string | null | undefined): string {
  const zone = typeof shop === "string" ? shop : shop?.timezone;
  return cleanZone(zone) ?? DEFAULT_ZONE;
}

export type DateStyle =
  /** "Jul 5, 2026" */
  | "date"
  /** "Jul 5, 2026, 3:04 PM EDT" */
  | "datetime"
  /** "Jul 5, 3:04 PM EDT": deadlines in emails and the inbox */
  | "deadline"
  /** "2026-07-05": CSV and file names */
  | "iso"
  /** "July 2026" */
  | "month"
  /** "Jul 2026" */
  | "monthShort";

const OPTIONS: Record<Exclude<DateStyle, "iso">, Intl.DateTimeFormatOptions> = {
  date: { month: "short", day: "numeric", year: "numeric" },
  datetime: { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" },
  deadline: { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" },
  month: { month: "long", year: "numeric" },
  monthShort: { month: "short", year: "numeric" },
};

function toDate(when: When): Date | null {
  if (when === null || when === undefined || when === "") return null;
  const d = when instanceof Date ? when : new Date(when);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Year, month (1-12) and day of an instant as seen in `zone`. */
export function localParts(date: Date, zone: string | null | undefined): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: shopZone(zone),
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Formats an instant in the shop's zone. Missing or unreadable dates give "". */
export function formatShopDate(when: When, zone: string | null | undefined, style: DateStyle = "date"): string {
  const date = toDate(when);
  if (!date) return "";
  if (style === "iso") {
    const p = localParts(date, zone);
    return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  }
  return new Intl.DateTimeFormat("en-US", { ...OPTIONS[style], timeZone: shopZone(zone) }).format(date);
}

/** "2026-07": the shop-local month an instant falls in. */
export function shopMonthKey(when: Date | string | number, zone: string | null | undefined): string {
  const date = toDate(when);
  if (!date) return "";
  const p = localParts(date, zone);
  return `${p.year}-${pad(p.month)}`;
}

/** "2026-07" -> "Jul 2026" ("July 2026" with long). Month keys have no zone. */
export function monthLabel(key: string, long = false): string {
  const [y, m] = key.split("-").map(Number);
  if (!y || !m) return key;
  return new Intl.DateTimeFormat("en-US", { month: long ? "long" : "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/** Minutes `zone` is ahead of UTC at `date` (Toronto in winter: -300). */
function offsetMinutes(date: Date, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

/** The UTC instant of a shop-local wall-clock time. Handles DST by re-checking the offset. */
function zonedTime(year: number, month: number, day: number, ms: number, zone: string): Date {
  const wall = Date.UTC(year, month - 1, day) + ms;
  let guess = wall - offsetMinutes(new Date(wall), zone) * 60_000;
  const second = wall - offsetMinutes(new Date(guess), zone) * 60_000;
  if (second !== guess) guess = second;
  return new Date(guess);
}

/** The last millisecond of the shop-local day `when` falls in, as a UTC instant. */
export function endOfShopDay(when: Date | string | number, zone: string | null | undefined): Date {
  const date = toDate(when) ?? new Date(NaN);
  if (Number.isNaN(date.getTime())) return date;
  const z = shopZone(zone);
  const p = localParts(date, z);
  // Start of the next local day minus 1 ms, so a 23-hour or 25-hour DST day still ends at local midnight.
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return new Date(zonedTime(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, z).getTime() - 1);
}

/** The first instant of the shop-local month with this key ("2026-07"), as a UTC instant. */
export function startOfShopMonth(key: string, zone: string | null | undefined): Date {
  const [y, m] = key.split("-").map(Number);
  return zonedTime(y, m, 1, 0, shopZone(zone));
}
