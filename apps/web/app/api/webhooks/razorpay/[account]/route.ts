import { after } from "next/server";
import { accountById } from "@/lib/payments/accounts";
import { refundOrder } from "@/lib/payments/refund";
import { confirmPayment } from "@/lib/payments/settle";
import { serverDb } from "@/lib/server-db";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Razorpay tells us about a payment here. Each shop has its own address and its own secret.
 * Any answer other than 2xx makes Razorpay send it again, for up to 24 hours.
 */
export async function POST(request: Request, { params }: { params: Promise<{ account: string }> }) {
  try {
    const { account: id } = await params;
    const account = UUID.test(id) ? await accountById(id) : null;
    if (!account) return reply(404, "unknown");
    // The signature covers the exact bytes that were sent.
    const event = account.provider.readEvent(Buffer.from(await request.arrayBuffer()), request.headers);
    if (event === "forged") return reply(401, "refused");
    if (!event) return reply(200, "ignored");

    // A shop knows its own webhook secret. Without this it could sign a payment for another shop's order.
    const { data, error } = await serverDb()
      .from("payments")
      .select("order_id, orders!inner (shop_id)")
      .eq("provider", "razorpay")
      .eq("provider_order_id", event.providerOrderId)
      .eq("orders.shop_id", account.shopId)
      .maybeSingle();
    if (error) throw new Error(`Could not read the payment (${error.code}).`);
    if (!data) return reply(200, "ignored"); // The shop also uses this account for something else.
    const result = await confirmPayment(event);
    if (result === "late_refund" || result === "amount_mismatch" || result === "extra_payment") {
      // After the answer, because Razorpay waits only 5 seconds. If this fails, the 5-minute check tries again.
      after(() => refundOrder(data.order_id).catch((error: unknown) => console.error("Refund failed:", error instanceof Error ? error.message : "unknown error")));
    }
    return reply(200, result);
  } catch (error) {
    console.error("Webhook failed:", error instanceof Error ? error.message : "unknown error");
    return reply(500, "failed");
  }
}

const reply = (status: number, result: string) => Response.json({ result }, { status });
