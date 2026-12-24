const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY = 24 * 60;
const WEEK = 7 * DAY;
/** India is 5 hours 30 minutes ahead of UTC all year. */
const INDIA_OFFSET_MS = 330 * 60_000;

/** Minutes since Monday 00:00. A shop that closes after midnight has an end past its own day. */
type Span = { start: number; length: number };

export type ShopHours = { open: boolean; label: string };

/** Reads shops.opening_hours, for example {"mon": ["09:00", "21:00"]}. A missing or broken day is closed. */
export function shopHours(openingHours: unknown, now: Date): ShopHours {
  const spans = readSpans(openingHours);
  const time = minuteOfWeek(now);

  let end = time;
  // Follow spans that touch, so a shop open past midnight does not seem to close at midnight.
  for (let steps = 0; steps <= spans.length; steps++) {
    const span = spans.find((s) => since(s.start, end) < s.length);
    if (!span) break;
    end += span.length - since(span.start, end);
  }
  if (end - time >= WEEK) return { open: true, label: "Open 24 hours" };
  if (end > time) return { open: true, label: `Open until ${clock(end)}` };

  const wait = Math.min(...spans.map((s) => since(time, s.start)));
  if (!Number.isFinite(wait)) return { open: false, label: "Closed" };
  return { open: false, label: `Closed. Opens ${dayName(time, time + wait)} at ${clock(time + wait)}` };
}

function readSpans(openingHours: unknown): Span[] {
  if (typeof openingHours !== "object" || openingHours === null) return [];
  const hours = openingHours as Record<string, unknown>;
  return DAYS.flatMap((day, index) => {
    const value = hours[day];
    if (!Array.isArray(value) || value.length !== 2) return [];
    const opens = readClock(value[0]);
    const closes = readClock(value[1]);
    if (opens === null || closes === null || opens === closes) return [];
    // 23:59 is how a time picker says "until midnight".
    const end = closes === DAY - 1 ? DAY : closes;
    return [{ start: index * DAY + opens, length: end > opens ? end - opens : end + DAY - opens }];
  });
}

function readClock(value: unknown): number | null {
  const match = typeof value === "string" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null;
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function minuteOfWeek(now: Date): number {
  const india = new Date(now.getTime() + INDIA_OFFSET_MS);
  const day = (india.getUTCDay() + 6) % 7; // getUTCDay starts on Sunday
  return day * DAY + india.getUTCHours() * 60 + india.getUTCMinutes();
}

/** Minutes from one moment to the next time another comes round in the week. */
function since(from: number, to: number): number {
  return (((to - from) % WEEK) + WEEK) % WEEK;
}

function dayName(now: number, then: number): string {
  const days = Math.floor(then / DAY) - Math.floor(now / DAY);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `on ${DAY_NAMES[Math.floor(then / DAY) % 7]}`;
}

function clock(minute: number): string {
  const ofDay = minute % DAY;
  const hour = Math.floor(ofDay / 60);
  const minutes = String(ofDay % 60).padStart(2, "0");
  return `${hour % 12 || 12}:${minutes} ${hour < 12 ? "am" : "pm"}`;
}
