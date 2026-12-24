import { shopHours } from "./opening-hours";
import type { ShopOptions } from "./shop-options";

/** The shop's PC sends a sign of life every minute. */
const OFFLINE_AFTER_MS = 3 * 60_000;

export type ShopStatus = { open: boolean; hoursLabel: string; online: boolean };
/** What the shop page asks for every minute. */
export type ShopNow = {
  status: ShopStatus;
  options: ShopOptions;
  /** Why cash orders are not possible now, or null. */
  cashProblem: string | null;
};

export function isOnline(lastSeenAt: string | null, now: Date): boolean {
  return lastSeenAt !== null && now.getTime() - Date.parse(lastSeenAt) < OFFLINE_AFTER_MS;
}

export function shopStatus(openingHours: unknown, lastSeenAt: string | null, now: Date): ShopStatus {
  const { open, label } = shopHours(openingHours, now);
  return { open, hoursLabel: label, online: isOnline(lastSeenAt, now) };
}

/** Cash needs someone at the counter. It does not need the shop's PC, because the order can wait for it. */
export function cashProblem(shop: { open: boolean; enabled: boolean; paused: boolean }): string | null {
  if (!shop.open) return "The shop is closed now. You can order when it opens.";
  if (!shop.enabled) return "This shop does not take cash orders here. Ask at the counter.";
  if (shop.paused) return "The shop has paused cash orders. Ask at the counter, or try again later.";
  return null;
}
