// When an order's files are deleted, and when an order that was never finished is ended.
// No database here, so it is easy to test. From the guide's "Files and privacy" table:
//
// | Papers collected                | Immediately                                              |
// | Printed but not collected       | At closing time the next day, and the order is expired  |
// | Uploaded but never paid         | After 1 hour (Ashil's 5-minute check ends these)         |
// | Cancelled, or cash order expired| Immediately                                              |
// | Paid but never printed          | At closing time the next day, with a refund              |
//
// Failed and unsure orders never end or refund by themselves: some paper may have come out, so the shopkeeper
// decides. But their files are deleted at closing time the day after they became failed or unsure, and the order
// stays on the dashboard. After that it cannot be reprinted. The same goes for an order stuck at "printing",
// such as one whose PC died and was never removed.
//
// "Closing time the next day" is never later than the night after it: a next day the shop is closed ends at
// midnight, and a shop that closes after midnight closes during the following night.

/** India is 5 hours 30 minutes ahead of UTC all year. */
const INDIA_OFFSET_MS = 330 * 60_000;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/**
 * Closing time on the day after `from`, in India. If the shop closes after midnight that day, the closing
 * time is early the next morning. If the shop is closed that day, the end of that day.
 */
export function closingTimeNextDay(openingHours: unknown, from: Date): Date {
  // The calendar day after "from", in India, starting at midnight India time.
  const india = new Date(from.getTime() + INDIA_OFFSET_MS);
  const nextMidnightUtc = Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), india.getUTCDate() + 1) - INDIA_OFFSET_MS;
  const day = DAYS[new Date(nextMidnightUtc + INDIA_OFFSET_MS).getUTCDay()]!;
  const endOfDay = new Date(nextMidnightUtc + 24 * 3600_000 - 1000);

  const hours = (openingHours as Record<string, unknown> | null)?.[day];
  if (!Array.isArray(hours) || hours.length !== 2) return endOfDay;
  const opens = minutes(hours[0]);
  const closes = minutes(hours[1]);
  // The same opening and closing time counts as closed, as on the shop page (opening-hours.ts).
  if (opens === null || closes === null || opens === closes) return endOfDay;
  // Closing at or before opening means after midnight, the next morning.
  const at = closes > opens ? closes : closes + 24 * 60;
  return new Date(nextMidnightUtc + at * 60_000);
}

function minutes(value: unknown): number | null {
  const match = typeof value === "string" ? /^(\d{2}):(\d{2})$/.exec(value) : null;
  if (!match) return null;
  const total = Number(match[1]) * 60 + Number(match[2]);
  return total <= 24 * 60 ? total : null;
}

export type CleanupOrder = {
  stage: string;
  paidAt: string | null;
  /** When the order last became printed. */
  printedAt: string | null;
  /** When the order last became failed, unsure or printing. */
  stuckAt?: string | null;
  /** True if any of its jobs was ever sent to a printer. */
  everSent: boolean;
  /** True if some of its files are not deleted yet. */
  hasFiles: boolean;
};

export type CleanupAction = "delete-files" | "expire" | "cancel" | "none";

/**
 * What the 15-minute cleanup does with one order.
 * - Finished orders lose their files.
 * - Printed but not collected: expired at closing time the next day. Its files go with it.
 * - Paid but never sent to a printer: cancelled at closing time the next day, which starts a full refund.
 * - Failed, unsure or stuck printing: never ended, but its files go at closing time the day after it reached that stage.
 */
export function cleanupAction(order: CleanupOrder, openingHours: unknown, now: Date): CleanupAction {
  if (["collected", "cancelled", "expired"].includes(order.stage)) return order.hasFiles ? "delete-files" : "none";
  if (order.stage === "printed" && order.printedAt) {
    return now > closingTimeNextDay(openingHours, new Date(order.printedAt)) ? "expire" : "none";
  }
  if (["failed", "unsure", "printing"].includes(order.stage) && order.stuckAt && order.hasFiles) {
    return now > closingTimeNextDay(openingHours, new Date(order.stuckAt)) ? "delete-files" : "none";
  }
  if (["queued", "scheduled", "awaiting_approval"].includes(order.stage) && order.paidAt && !order.everSent) {
    if (now <= closingTimeNextDay(openingHours, new Date(order.paidAt))) return "none";
    // A paid order waiting for the customer can expire. The others are cancelled. Both give the money back.
    return order.stage === "scheduled" ? "expire" : "cancel";
  }
  return "none";
}
