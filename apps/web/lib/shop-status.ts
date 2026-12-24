import { shopHours } from "./opening-hours";

/** The shop's PC sends a sign of life every minute. */
const OFFLINE_AFTER_MS = 3 * 60_000;

export type ShopStatus = { open: boolean; hoursLabel: string; online: boolean };

export function shopStatus(openingHours: unknown, lastSeenAt: string | null, now: Date): ShopStatus {
  const { open, label } = shopHours(openingHours, now);
  const online = lastSeenAt !== null && now.getTime() - Date.parse(lastSeenAt) < OFFLINE_AFTER_MS;
  return { open, hoursLabel: label, online };
}
