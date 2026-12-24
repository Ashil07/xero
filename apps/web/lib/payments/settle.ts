import "server-only";
import { serverDb } from "../server-db";
import { providerForShop } from "./accounts";
import { isOver } from "./expiry";
import type { PaymentEvent } from "./provider";

/** Tells the database about money that really arrived. It decides what that means, and does it only once. */
export async function confirmPayment(event: PaymentEvent): Promise<string> {
  const { data, error } = await serverDb().rpc("confirm_payment", {
    p_provider: "razorpay",
    p_provider_order_id: event.providerOrderId,
    p_provider_payment_id: event.paymentId,
    p_amount_paise: event.amountPaise,
    p_event_id: event.id,
    p_event_type: event.type,
  });
  if (error) throw new Error(`Could not confirm a payment (${error.code}).`);
  return data as string;
}

/**
 * Asks Razorpay directly about an order's open payments, in case a webhook never came. Then ends the
 * order if its time is over. Safe to run at the same moment as a webhook or another check.
 */
export async function settleOrder(orderId: string): Promise<void> {
  const db = serverDb();
  const [found, open] = await Promise.all([
    db.from("orders").select("shop_id, stage, expires_at").eq("id", orderId).single(),
    db.from("payments").select("provider_order_id").eq("order_id", orderId).eq("provider", "razorpay").eq("status", "created"),
  ]);
  const failed = found.error ?? open.error;
  if (failed) throw new Error(`Could not read the order's payments (${failed.code}).`);
  const { shop_id: shopId, stage, expires_at: expiresAt } = found.data!;

  let problem: unknown = null;
  let pending = false;
  try {
    if (open.data!.length > 0) {
      const provider = await providerForShop(shopId);
      if (!provider) throw new Error("The shop's payment account is gone.");
      for (const { provider_order_id: providerOrderId } of open.data!) {
        for (const payment of await provider.paymentsFor(providerOrderId)) {
          if (payment.state === "pending") pending = true;
          if (payment.state !== "paid") continue;
          await confirmPayment({ id: null, type: "check", providerOrderId, paymentId: payment.id, amountPaise: payment.amountPaise });
        }
      }
    }
  } catch (error) {
    problem = error;
  }

  if (stage === "awaiting_payment" && isOver(expiresAt, pending || problem !== null, new Date())) await expireOrder(orderId);
  if (problem) throw problem;
}

/** Ends an unpaid order. Refused by the database, without harm, if it was paid or taken a moment ago. */
export async function expireOrder(orderId: string): Promise<void> {
  const { error } = await serverDb().rpc("transition_order", { p_order_id: orderId, p_to: "expired" });
  if (error && error.code !== "23514") throw new Error(`Could not expire the order (${error.code}).`);
}
