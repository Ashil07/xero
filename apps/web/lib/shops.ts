import "server-only";
import { cache } from "react";
import type { Rate } from "@print-shop/shared";
import { takesOnlinePayment } from "./payments/accounts";
import { serverDb } from "./server-db";
import { shopOptions, type ShopOptions } from "./shop-options";
import { cashProblem, isOnline, onlineProblem, shopStatus, type ShopNow } from "./shop-status";

export type Shop = ShopNow & { id: string; name: string; slug: string; mixedFileMode: string };

/** Returns null if no shop has this slug. */
export const findShop = cache(async (slug: string): Promise<Shop | null> => {
  if (!/^[a-z0-9-]{3,50}$/.test(slug)) return null;
  const { data: shop, error } = await serverDb()
    .from("shops")
    .select("id, name, slug, opening_hours, mixed_file_mode, cash_enabled, cash_paused")
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(`Could not read the shop (${error.code}).`);
  if (!shop) return null;

  const now = new Date();
  const [{ lastSeen, options }, account] = await Promise.all([readPrinting(shop.id, now), takesOnlinePayment(shop.id)]);
  const status = shopStatus(shop.opening_hours, lastSeen, now);
  return {
    id: shop.id,
    name: shop.name,
    slug: shop.slug,
    mixedFileMode: shop.mixed_file_mode,
    status,
    options,
    cashProblem: cashProblem({ open: status.open, enabled: shop.cash_enabled, paused: shop.cash_paused }),
    onlinePay: account ? { problem: onlineProblem({ open: status.open, online: status.online, account }) } : null,
  };
});

type Printing = { lastSeen: string | null; options: ShopOptions; rates: Rate[] };

/** What a shop can print right now, and its prices. */
export async function readPrinting(shopId: string, now = new Date()): Promise<Printing> {
  const db = serverDb();
  const [devices, printers, rateRows] = await Promise.all([
    db.from("devices").select("id, last_seen_at").eq("shop_id", shopId).is("revoked_at", null),
    db.from("printers").select("device_id, can_bw, can_colour, can_double_sided").eq("shop_id", shopId).eq("enabled", true),
    db.from("rates").select("kind, sides, price_paise").eq("shop_id", shopId),
  ]);
  const failed = devices.error ?? printers.error ?? rateRows.error;
  if (failed) throw new Error(`Could not read the shop's printers (${failed.code}).`);

  const seen = new Map(devices.data!.map((device) => [device.id, device.last_seen_at as string | null]));
  const lastSeen = [...seen.values()].filter((time) => time !== null).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  const rates = rateRows.data!.map(({ kind, sides, price_paise }): Rate => ({ kind, sides, pricePaise: price_paise }));
  const options = shopOptions(
    // A printer on a PC whose login was cancelled does not count.
    printers.data!.filter((printer) => seen.has(printer.device_id)).map((printer) => ({
      bw: printer.can_bw,
      colour: printer.can_colour,
      doubleSided: printer.can_double_sided,
      online: isOnline(seen.get(printer.device_id)!, now),
    })),
    rates,
  );
  return { lastSeen, options, rates };
}
