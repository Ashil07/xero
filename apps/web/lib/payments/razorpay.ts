import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentEvent, PaymentProvider, ProviderPayment } from "./provider";

export type RazorpayKeys = { keyId: string; keySecret: string; webhookSecret: string };

const TIMEOUT_MS = 10_000;
/** The shortest time Razorpay allows. A payment that the bank confirms later goes back to the customer by itself. */
const CAPTURE_MINUTES = 12;

export class Razorpay implements PaymentProvider {
  constructor(
    private readonly keys: RazorpayKeys,
    private readonly api = razorpayUrl(process.env.RAZORPAY_API_URL),
  ) {
    // Money can only go one way until refunds work (step C6), so real payments stay impossible.
    if (!keys.keyId.startsWith("rzp_test_")) throw new Error("Only Razorpay test mode keys are allowed for now.");
  }

  get publicKey(): string {
    return this.keys.keyId;
  }

  async createOrder(amountPaise: number, receipt: string): Promise<string> {
    const order = await this.call("POST", "/v1/orders", {
      amount: amountPaise,
      currency: "INR",
      receipt,
      payment: {
        capture: "automatic",
        capture_options: { automatic_expiry_period: CAPTURE_MINUTES, manual_expiry_period: CAPTURE_MINUTES, refund_speed: "normal" },
      },
    });
    const { id, amount, currency } = record(order);
    if (typeof id !== "string" || amount !== amountPaise || currency !== "INR") throw new Error("Razorpay gave an unexpected order.");
    return id;
  }

  async paymentsFor(providerOrderId: string): Promise<ProviderPayment[]> {
    const { items } = record(await this.call("GET", `/v1/orders/${encodeURIComponent(providerOrderId)}/payments`));
    if (!Array.isArray(items)) throw new Error("Razorpay gave an unexpected list of payments.");
    return items.flatMap((item) => {
      const { id, amount, currency, status } = record(item);
      if (typeof id !== "string" || !Number.isSafeInteger(amount) || currency !== "INR") return [];
      const state = status === "captured" ? "paid" : status === "created" || status === "authorized" ? "pending" : "failed";
      return [{ id, amountPaise: amount as number, state } as const];
    });
  }

  readEvent(body: Buffer, headers: Headers): PaymentEvent | "forged" | null {
    if (!this.isSigned(body, headers.get("x-razorpay-signature"))) return "forged";
    const { event, payload } = record(parse(body));
    if (event !== "payment.captured" && event !== "order.paid") return null;
    const { id, order_id, amount, currency, status } = record(record(record(payload).payment).entity);
    // A payment made outside our app has no order_id.
    if (typeof id !== "string" || typeof order_id !== "string" || !Number.isSafeInteger(amount)) return null;
    if (currency !== "INR" || status !== "captured") return null;
    return { id: headers.get("x-razorpay-event-id"), type: event, providerOrderId: order_id, paymentId: id, amountPaise: amount as number };
  }

  private isSigned(body: Buffer, signature: string | null): boolean {
    if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
    const expected = createHmac("sha256", this.keys.webhookSecret).update(body).digest();
    return timingSafeEqual(expected, Buffer.from(signature, "hex"));
  }

  private async call(method: "GET" | "POST", path: string, body?: object): Promise<unknown> {
    const login = Buffer.from(`${this.keys.keyId}:${this.keys.keySecret}`).toString("base64");
    let response: Response;
    try {
      response = await fetch(this.api + path, {
        method,
        headers: { authorization: `Basic ${login}`, "content-type": "application/json" },
        body: body && JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new Error("Razorpay did not answer.");
    }
    // Only the number is kept, because the message could hold payment details.
    if (!response.ok) throw new Error(`Razorpay refused the request (${response.status}).`);
    return response.json();
  }
}

/** Tests use a fake Razorpay on this computer. Any other address would receive the shop's keys. */
export function razorpayUrl(override: string | undefined): string {
  if (!override) return "https://api.razorpay.com";
  if (!["localhost", "127.0.0.1"].includes(new URL(override).hostname)) throw new Error("RAZORPAY_API_URL can only be this computer.");
  return override;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}
function parse(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    return null;
  }
}
