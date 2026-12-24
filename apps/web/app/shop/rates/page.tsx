import type { Metadata } from "next";
import { APP_NAME } from "@print-shop/shared";
import { pageMember } from "@/lib/shop-member";
import { toRateForm } from "@/lib/shop-rates";
import { ShopFrame } from "../shop-frame";
import { RatesForm } from "./rates-form";

export const metadata: Metadata = { title: `Rates | ${APP_NAME}` };

export default async function RatesPage() {
  const { db, member } = await pageMember("owner");
  const { data, error } = await db.from("rates").select("kind, sides, price_paise").eq("shop_id", member.shopId);
  if (error) throw new Error(`Could not read the rates (${error.code}).`);

  return (
    <ShopFrame member={member}>
      <h1 className="text-xl font-semibold">Rates</h1>
      <p className="mt-1 text-quiet">
        The price of one printed side, in rupees. Blank sides are free. A side counts as colour if anything on it is colour. Cash and
        online prices are the same.
      </p>
      <RatesForm initial={toRateForm(data)} />
    </ShopFrame>
  );
}
