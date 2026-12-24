import { shopHours } from "./opening-hours";
import type { ShopOptions } from "./shop-options";

/** The shop's PC sends a sign of life every minute. */
const OFFLINE_AFTER_MS = 3 * 60_000;

export type ShopStatus = { open: boolean; hoursLabel: string; online: boolean };
/** What the shop page asks for every minute. */
export type ShopNow = { status: ShopStatus; options: ShopOptions };

export function isOnline(lastSeenAt: string | null, now: Date): boolean {
  return lastSeenAt !== null && now.getTime() - Date.parse(lastSeenAt) < OFFLINE_AFTER_MS;
}

export function shopStatus(openingHours: unknown, lastSeenAt: string | null, now: Date): ShopStatus {
  const { open, label } = shopHours(openingHours, now);
  return { open, hoursLabel: label, online: isOnline(lastSeenAt, now) };
}
