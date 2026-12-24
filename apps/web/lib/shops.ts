import "server-only";
import { cache } from "react";
import { serverDb } from "./server-db";
import { shopOptions } from "./shop-options";
import { isOnline, shopStatus, type ShopNow } from "./shop-status";

export type Shop = ShopNow & { id: string; name: string; slug: string; mixedFileMode: string };

/** Returns null if no shop has this slug. */
export const findShop = cache(async (slug: string): Promise<Shop | null> => {
  if (!/^[a-z0-9-]{3,50}$/.test(slug)) return null;
  const db = serverDb();
  const { data: shop, error } = await db
    .from("shops")
    .select("id, name, slug, opening_hours, mixed_file_mode")
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(`Could not read the shop (${error.code}).`);
  if (!shop) return null;

  const [devices, printers, rates] = await Promise.all([
    db.from("devices").select("id, last_seen_at").eq("shop_id", shop.id).is("revoked_at", null),
    db.from("printers").select("device_id, can_bw, can_colour, can_double_sided").eq("shop_id", shop.id).eq("enabled", true),
    db.from("rates").select("kind, sides").eq("shop_id", shop.id),
  ]);
  const failed = devices.error ?? printers.error ?? rates.error;
  if (failed) throw new Error(`Could not read the shop's printers (${failed.code}).`);

  const now = new Date();
  const seen = new Map(devices.data!.map((device) => [device.id, device.last_seen_at as string | null]));
  const lastSeen = [...seen.values()].filter((time) => time !== null).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  return {
    id: shop.id,
    name: shop.name,
    slug: shop.slug,
    mixedFileMode: shop.mixed_file_mode,
    status: shopStatus(shop.opening_hours, lastSeen, now),
    options: shopOptions(
      // A printer on a PC whose login was cancelled does not count.
      printers.data!.filter((printer) => seen.has(printer.device_id)).map((printer) => ({
        bw: printer.can_bw,
        colour: printer.can_colour,
        doubleSided: printer.can_double_sided,
        online: isOnline(seen.get(printer.device_id)!, now),
      })),
      rates.data!,
    ),
  };
});
