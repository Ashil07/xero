"use client";

import type { ShopNow } from "@/lib/shop-status";
import { ShopStatusLines } from "./shop-status-lines";
import { Upload } from "./upload";
import { useShopNow } from "./use-shop-now";

export function OrderForm({ shop, initial }: { shop: string; initial: ShopNow }) {
  const { status } = useShopNow(shop, initial);
  return (
    <>
      <ShopStatusLines status={status} />
      <Upload shop={shop} />
    </>
  );
}
