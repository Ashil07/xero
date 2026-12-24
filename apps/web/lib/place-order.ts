import "server-only";
import { prepareOrder } from "./prepare-order";
import type { QuoteAnswer } from "./quote";
import { serverDb } from "./server-db";
import { checkShop, type PayMethod } from "./shop-check";
import { ORDER_TOKEN_HEADER } from "./upload-api";
import { badRequest, closed, findOpenOrder, refused, UploadError, type OpenOrder } from "./upload-order";

/** placed: false means the price is not the one the customer saw, so nothing was ordered. */
export type PlaceAnswer = { placed: true } | { placed: false; quote: QuoteAnswer };

/** Razorpay takes no less than this. */
const MIN_ONLINE_PAISE = 100;

/**
 * Places an order. A cash order then waits for the shop, and an online one for its payment. Safe to repeat: if the answer was lost on the way, the phone asks again and
 * learns that the order is placed.
 */
export async function placeOrder(request: Request, body: Record<string, unknown>, method: PayMethod): Promise<PlaceAnswer> {
  try {
    const order = await findOpenOrder(request);
    if (!order) throw badRequest();
    return await place(order, body, method);
  } catch (error) {
    if (error instanceof UploadError && error.code === "closed" && (await isPlaced(request))) return { placed: true };
    throw error;
  }
}

async function place(order: OpenOrder, { files, settings, totalPaise }: Record<string, unknown>, method: PayMethod): Promise<PlaceAnswer> {
  if (!Number.isSafeInteger(totalPaise)) throw badRequest();
  if (method === "online" && (totalPaise as number) < MIN_ONLINE_PAISE) throw refused("Online payment starts at ₹1. Pay cash for this order.");
  const db = serverDb();
  const shop = await db.from("orders").select("shop_id").eq("id", order.id).single();
  if (shop.error) throw new Error(`Could not read the order (${shop.error.code}).`);
  await checkShop(shop.data.shop_id, method);

  // The total the customer saw is only compared, never used. A PDF and price are saved only if it
  // matches, so whatever is locked below is something this customer agreed to.
  const { saved, quote } = await prepareOrder(order, files, settings, totalPaise as number);
  if (!saved) return { placed: false, quote };

  const chosen = await db.from("orders").update({ payment_method: method }).eq("id", order.id);
  if (chosen.error?.code === "23514") throw closed();
  if (chosen.error) throw new Error(`Could not save the way to pay (${chosen.error.code}).`);

  const moved = await db.rpc("transition_order", { p_order_id: order.id, p_to: method === "cash" ? "awaiting_approval" : "awaiting_payment" });
  if (!moved.error) return { placed: true };
  if (moved.error.code !== "23514") throw new Error(`Could not place the order (${moved.error.code}).`);
  const now = await db.from("orders").select("stage").eq("id", order.id).single();
  if (now.error) throw new Error(`Could not read the order (${now.error.code}).`);
  if (now.data.stage !== "uploaded") throw closed();
  throw refused("Your files changed. Check them, then try again."); // A file was removed a moment ago.
}

async function isPlaced(request: Request): Promise<boolean> {
  const { data, error } = await serverDb()
    .from("orders")
    .select("stage")
    .eq("status_token", request.headers.get(ORDER_TOKEN_HEADER) ?? "")
    .not("stage", "in", "(uploaded,expired)")
    .maybeSingle();
  if (error) throw new Error(`Could not read the order (${error.code}).`);
  return data !== null;
}
