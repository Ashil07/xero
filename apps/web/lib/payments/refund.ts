import "server-only";
import { serverDb } from "../server-db";
import { providerForShop } from "./accounts";
import { nextRefundStep } from "./next-refund";
import { RefusedError, type PaymentProvider } from "./provider";

type Problem = "no_account" | "no_answer" | "low_balance" | "refused";
type Due = { id: string; provider_payment_id: string; amount_paise: number; orders: { shop_id: string } };

/**
 * Returns one payment to the customer, or finds out how its refund is going. Safe to repeat, and to run
 * twice at once: we look for an existing refund first, Razorpay refuses a second refund with the same
 * receipt, and it never returns more than was paid.
 */
export async function refundPayment(paymentId: string): Promise<void> {
  const { data, error } = await serverDb()
    .from("payments")
    .select("id, provider_payment_id, amount_paise, orders!inner (shop_id)")
    .eq("id", paymentId)
    .eq("provider", "razorpay")
    .eq("status", "refund_due")
    .maybeSingle();
  if (error) throw new Error(`Could not read the refund (${error.code}).`);
  if (!data) return; // Already returned.
  const due = data as unknown as Due;

  let provider: PaymentProvider | null;
  try {
    provider = await providerForShop(due.orders.shop_id);
  } catch (failure) {
    await wait(due.id, "no_account");
    throw failure;
  }
  if (!provider) return wait(due.id, "no_account");

  try {
    const look = async () => nextRefundStep(due.amount_paise, await provider.refundsFor(due.provider_payment_id));
    let step = await look();
    if (step.do === "send") {
      await provider.refund(due.provider_payment_id, step.amountPaise, due.id).catch(async (failure: unknown) => {
        // Another check may have sent it a moment ago, or the answer was lost on the way. So look again.
        step = await look().catch(() => step);
        if (step.do === "send") throw failure;
      });
      if (step.do === "send") step = await look();
    }
    // Razorpay took it but does not list it yet. The next check finds it.
    if (step.do === "send") return await wait(due.id, "no_answer");
    await save(due.id, step.state, { p_refund_id: step.refundId });
  } catch (failure) {
    if (failure instanceof SaveError) throw failure;
    await wait(due.id, failure instanceof RefusedError ? (failure.lowBalance ? "low_balance" : "refused") : "no_answer");
    throw failure;
  }
}

/** Sends back everything that is due for one order. */
export async function refundOrder(orderId: string): Promise<void> {
  const { data, error } = await serverDb().from("payments").select("id").eq("order_id", orderId).eq("provider", "razorpay").eq("status", "refund_due");
  if (error) throw new Error(`Could not read the order's refunds (${error.code}).`);
  for (const { id } of data) await refundPayment(id);
}

class SaveError extends Error {}

const wait = (paymentId: string, problem: Problem) => save(paymentId, "waiting", { p_problem: problem });

async function save(paymentId: string, state: string, details: { p_refund_id?: string; p_problem?: Problem }): Promise<void> {
  const { error } = await serverDb().rpc("save_refund", { p_payment_id: paymentId, p_state: state, ...details });
  if (error) throw new SaveError(`Could not save the refund (${error.code}).`);
}
