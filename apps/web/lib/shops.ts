import "server-only";
import { cache } from "react";
import { serverDb } from "./server-db";
import { shopStatus, type ShopStatus } from "./shop-status";

export type Shop = { id: string; name: string; slug: string; mixedFileMode: string; status: ShopStatus };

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

  const { data: devices, error: devicesError } = await db
    .from("devices")
    .select("last_seen_at")
    .eq("shop_id", shop.id)
    .is("revoked_at", null)
    .not("last_seen_at", "is", null)
    .order("last_seen_at", { ascending: false })
    .limit(1);
  if (devicesError) throw new Error(`Could not read the shop's PCs (${devicesError.code}).`);

  return {
    id: shop.id,
    name: shop.name,
    slug: shop.slug,
    mixedFileMode: shop.mixed_file_mode,
    status: shopStatus(shop.opening_hours, devices[0]?.last_seen_at ?? null, new Date()),
  };
});
