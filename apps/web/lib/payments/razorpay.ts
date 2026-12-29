import { createHmac, timingSafeEqual } from "node:crypto";
import { RefusedError, type PaymentEvent, type PaymentProvider, type ProviderPayment, type ProviderRefund } from "./provider";

export type RazorpayKeys = { keyId: string; keySecret: string; webhookSecret: string };

const TIMEOUT_MS = 10_000;
/** The shortest time Razorpay allows. A payment that the bank confirms later goes back to the customer by itself. */
const CAPTURE_MINUTES = 12;

export class Razorpay implements PaymentProvider {
  constructor(
    private readonly keys: RazorpayKeys,
    private readonly api = razorpayUrl(process.env.RAZORPAY_API_URL),
  ) {
    // Real payments stay impossible until refunds have been tried with the real Razorpay in test mode.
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

  async refundsFor(paymentId: string): Promise<ProviderRefund[]> {
    // Without a count, Razorpay lists only the last 10.
    const { items } = record(await this.call("GET", `/v1/payments/${encodeURIComponent(paymentId)}/refunds?count=100`));
    if (!Array.isArray(items)) throw new Error("Razorpay gave an unexpected list of refunds.");
    return items.map((item) => {
      const { id, amount, status } = record(item);
      // Skipping one that we cannot read could send the money twice.
      if (typeof id !== "string" || !Number.isSafeInteger(amount)) throw new Error("Razorpay gave an unexpected refund.");
      const state = status === "processed" ? "done" : status === "failed" ? "failed" : "pending";
      return { id, amountPaise: amount as number, state } as const;
    });
  }

  async refund(paymentId: string, amountPaise: number, receipt: string): Promise<void> {
    await this.call("POST", `/v1/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise, speed: "normal", receipt });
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

  /** Whether Razorpay accepts these keys. Only reads. Throws if it did not answer. */
  acceptsKeys = () => this.canRead("/v1/orders?count=1");

  /** Whether these keys belong to the account that made this order. Another account's order is refused. */
  ownsOrder = (providerOrderId: string) => this.canRead(`/v1/orders/${encodeURIComponent(providerOrderId)}`);

  private async canRead(path: string): Promise<boolean> {
    try {
      await this.call("GET", path);
      return true;
    } catch (failure) {
      if (failure instanceof RefusedError) return false;
      throw failure;
    }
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
    if (!response.ok) {
      const message = `Razorpay refused the request (${response.status}).`;
      // A server error, or "too many requests" (429), says nothing about the request itself. We ask again later.
      if (response.status >= 500 || response.status === 429) throw new Error(message);
      const { description } = record(record(await response.json().catch(() => null)).error);
      throw new RefusedError(message, typeof description === "string" && /enough balance/i.test(description));
    }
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
