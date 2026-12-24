import "server-only";
import type { OrderStage } from "@print-shop/shared";
import type { OrderView } from "./order-view";
import { expireOrder, settleOrder } from "./payments/settle";
import { refundView, type RefundRow } from "./refund-view";
import { readWait } from "./read-wait";
import { serverDb } from "./server-db";

const COLUMNS =
  "id, shop_id, stage, payment_method, pickup_code, total_paise, sheet_count, colour_sheets, double_sided, mixed_file_mode, expires_at, paid_at, shops (name, slug), payments (provider, status, amount_paise, provider_refund_id, refund_problem)";

/** What the holder of a private link may see. Null if there is no such order, or it was never placed. */
export async function readOrder(token: string): Promise<OrderView | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  let order = await find(token);
  if (order?.stage === "awaiting_approval" && !order.paid_at && Date.parse(order.expires_at) <= Date.now()) {
    await expireOrder(order.id);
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
  const secondsLeft = order.expires_at ? (Date.parse(order.expires_at) - Date.now()) / 1000 : 0;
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
    minutesLeft: secondsLeft > 0 ? Math.max(1, Math.round(secondsLeft / 60)) : null,
    refund: refundView(order.payments as RefundRow[]),
    waitMinutes: waits ? await readWait(order.shop_id, plan, order.id) : null,
  };
}

/** Asks Razorpay about an order that is waiting for its payment. If that fails, the next check tries again. */
export async function settleByToken(token: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(token)) return;
  const order = await find(token);
  if (order?.stage !== "awaiting_payment") return;
  await settleOrder(order.id).catch((error: unknown) => {
    console.error("Payment check failed:", error instanceof Error ? error.message : "unknown error");
  });
}

async function find(token: string) {
  const { data, error } = await serverDb().from("orders").select(COLUMNS).eq("status_token", token).maybeSingle();
  if (error) throw new Error(`Could not read the order (${error.code}).`);
  return data;
}
