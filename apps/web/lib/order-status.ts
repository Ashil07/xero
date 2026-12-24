import "server-only";
import type { OrderStage } from "@print-shop/shared";
import type { OrderView } from "./order-view";
import { readWait } from "./read-wait";
import { serverDb } from "./server-db";

const COLUMNS =
  "id, shop_id, stage, payment_method, pickup_code, total_paise, sheet_count, colour_sheets, double_sided, mixed_file_mode, expires_at, paid_at, refund_status, shops (name, slug)";

/** What the holder of a private link may see. Null if there is no such order, or it was never placed. */
export async function readOrder(token: string): Promise<OrderView | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  let order = await find(token);
  if (order?.stage === "awaiting_approval" && !order.paid_at && Date.parse(order.expires_at) <= Date.now()) {
    const { error } = await serverDb().rpc("transition_order", { p_order_id: order.id, p_to: "expired" });
    // Refused means the shopkeeper took the cash at this very moment.
    if (error && error.code !== "23514") throw new Error(`Could not expire the order (${error.code}).`);
    order = await find(token);
  }
  if (!order || !order.payment_method || order.stage === "uploaded") return null;

  const stage = order.stage as OrderStage;
  const waits = ["awaiting_approval", "scheduled", "queued", "printing"].includes(stage);
  const plan = {
    sheetCount: order.sheet_count,
    colourSheets: order.colour_sheets,
    doubleSided: order.double_sided,
    mixedFileMode: order.mixed_file_mode,
  };
  const { name, slug } = order.shops as unknown as { name: string; slug: string };
  return {
    shop: { name, slug },
    stage,
    pickupCode: order.pickup_code,
    totalPaise: order.total_paise,
    sheetCount: order.sheet_count,
    cash: order.payment_method === "cash",
    paid: order.paid_at !== null,
    // Counted here, because the clock of a phone can be wrong. Rounded, because the database's clock
    // can be a little ahead of ours.
    minutesLeft: order.expires_at ? Math.max(1, Math.round((Date.parse(order.expires_at) - Date.now()) / 60_000)) : null,
    waitMinutes: waits ? await readWait(order.shop_id, plan, order.id) : null,
  };
}

async function find(token: string) {
  const { data, error } = await serverDb().from("orders").select(COLUMNS).eq("status_token", token).maybeSingle();
  if (error) throw new Error(`Could not read the order (${error.code}).`);
  return data;
}
