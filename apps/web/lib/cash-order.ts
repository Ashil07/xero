import "server-only";
import { prepareOrder } from "./prepare-order";
import type { QuoteAnswer } from "./quote";
import { serverDb } from "./server-db";
import { cashProblem, shopStatus } from "./shop-status";
import { badRequest, closed, findOpenOrder, refused, UploadError, type OpenOrder } from "./upload-order";
import { ORDER_TOKEN_HEADER } from "./upload-api";

/** placed: false means the price is not the one the customer saw, so nothing was ordered. */
export type CashAnswer = { placed: true } | { placed: false; quote: QuoteAnswer };

/**
 * Places a cash order. Safe to repeat: if the answer was lost on the way, the phone asks again and
 * learns that the order is placed.
 */
export async function placeCashOrder(request: Request, body: Record<string, unknown>): Promise<CashAnswer> {
  try {
    const order = await findOpenOrder(request);
    if (!order) throw badRequest();
    return await place(order, body);
  } catch (error) {
    if (error instanceof UploadError && error.code === "closed" && (await isPlaced(request))) return { placed: true };
    throw error;
  }
}

async function place(order: OpenOrder, { files, settings, totalPaise }: Record<string, unknown>): Promise<CashAnswer> {
  if (!Number.isSafeInteger(totalPaise)) throw badRequest();
  await checkShop(order);

  // The total the customer saw is only compared, never used. A PDF and price are saved only if it
  // matches, so whatever is locked below is something this customer agreed to.
  const { saved, quote } = await prepareOrder(order, files, settings, totalPaise as number);
  if (!saved) return { placed: false, quote };

  const db = serverDb();
  const chosen = await db.from("orders").update({ payment_method: "cash" }).eq("id", order.id);
  if (chosen.error?.code === "23514") throw closed();
  if (chosen.error) throw new Error(`Could not choose cash (${chosen.error.code}).`);

  const moved = await db.rpc("transition_order", { p_order_id: order.id, p_to: "awaiting_approval" });
  if (!moved.error) return { placed: true };
  if (moved.error.code !== "23514") throw new Error(`Could not place the order (${moved.error.code}).`);
  const now = await db.from("orders").select("stage").eq("id", order.id).single();
  if (now.error) throw new Error(`Could not read the order (${now.error.code}).`);
  if (now.data.stage !== "uploaded") throw closed();
  throw refused("Your files changed. Check them, then try again."); // A file was removed a moment ago.
}

async function checkShop(order: OpenOrder): Promise<void> {
  const db = serverDb();
  const { data, error } = await db.from("orders").select("shops (opening_hours, cash_enabled, cash_paused)").eq("id", order.id).single();
  if (error) throw new Error(`Could not read the shop (${error.code}).`);
  const shop = data.shops as unknown as { opening_hours: unknown; cash_enabled: boolean; cash_paused: boolean };
  const { open } = shopStatus(shop.opening_hours, null, new Date());
  const problem = cashProblem({ open, enabled: shop.cash_enabled, paused: shop.cash_paused });
  if (problem) throw refused(problem);
}

async function isPlaced(request: Request): Promise<boolean> {
  const { data, error } = await serverDb()
    .from("orders")
    .select("stage")
    .eq("status_token", request.headers.get(ORDER_TOKEN_HEADER) ?? "")
    .eq("payment_method", "cash")
    .not("stage", "in", "(uploaded,expired)")
    .maybeSingle();
  if (error) throw new Error(`Could not read the order (${error.code}).`);
  return data !== null;
}
