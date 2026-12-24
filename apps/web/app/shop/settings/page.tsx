import type { Metadata } from "next";
import { APP_NAME } from "@print-shop/shared";
import { pageMember } from "@/lib/shop-member";
import { fromShopRow, SHOP_COLUMNS } from "@/lib/shop-settings";
import { ShopFrame } from "../shop-frame";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: `Shop settings | ${APP_NAME}` };

export default async function SettingsPage() {
  const { db, member } = await pageMember("owner");
  const { data, error } = await db.from("shops").select(SHOP_COLUMNS).eq("id", member.shopId).single();
  if (error) throw new Error(`Could not read the shop settings (${error.code}).`);

  return (
    <ShopFrame member={member}>
      <h1 className="text-xl font-semibold">Settings</h1>
      <p className="mt-1 text-quiet">The shop page address is /s/{member.shopSlug}. It cannot change, because it is in the printed QR code.</p>
      <SettingsForm initial={fromShopRow(data)} />
    </ShopFrame>
  );
}
