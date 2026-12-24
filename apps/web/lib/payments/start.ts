import "server-only";
import { serverDb } from "../server-db";
import { checkShop } from "../shop-check";
import { UploadError } from "../upload-order";
import { providerForShop } from "./accounts";
import { settleOrder } from "./settle";

/** What the customer's page needs to open the payment window. */
export type PaymentTicket = { key: string; orderId: string; amountPaise: number; shopName: string; secondsLeft: number };

/** Below this, a payment would probably finish too late. */
const MIN_SECONDS = 30;

/** Null if there is nothing to pay now, for example because it was paid already. */
export async function startPayment(token: string): Promise<PaymentTicket | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const first = await find(token);
  if (first?.stage !== "awaiting_payment") return null;
  // The customer may have paid already in a window that was closed. Never ask for money twice.
  await settleOrder(first.id);
  const order = await find(token);
  if (order?.stage !== "awaiting_payment") return null;
  const secondsLeft = Math.floor((Date.parse(order.expires_at) - Date.now()) / 1000);
  if (secondsLeft < MIN_SECONDS) return null;
  await checkShop(order.shop_id, "online");

  const provider = await providerForShop(order.shop_id);
  if (!provider) throw new Error("The shop's payment account is gone.");
  const ticket = { key: provider.publicKey, amountPaise: order.total_paise as number, shopName: (order.shops as unknown as { name: string }).name, secondsLeft };

  const db = serverDb();
  const open = await db
    .from("payments")
    .select("provider_order_id")
    .eq("order_id", order.id)
    .eq("status", "created")
    .order("created_at", { ascending: false })
    .limit(1);
  if (open.error) throw new Error(`Could not read the order's payments (${open.error.code}).`);
  if (open.data[0]) return { ...ticket, orderId: open.data[0].provider_order_id };

  const orderId = await provider.createOrder(ticket.amountPaise, String(order.order_number)).catch(() => {
    throw new UploadError(503, "server", "Razorpay did not answer. You have not paid anything. Try again.");
  });
  // Saved before the customer can pay, so every payment that arrives is known.
  const saved = await db
    .from("payments")
    .insert({ order_id: order.id, provider: "razorpay", provider_order_id: orderId, amount_paise: ticket.amountPaise });
  if (saved.error?.code === "23514") return null; // The order ended a moment ago.
  if (saved.error) throw new Error(`Could not save the payment (${saved.error.code}).`);
  return { ...ticket, orderId };
}

async function find(token: string) {
  const { data, error } = await serverDb()
    .from("orders")
    .select("id, order_number, shop_id, stage, total_paise, expires_at, shops (name)")
    .eq("status_token", token)
    .maybeSingle();
  if (error) throw new Error(`Could not read the order (${error.code}).`);
  return data;
}
