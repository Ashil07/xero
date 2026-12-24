/** What we need from a payment company. Razorpay is the first one, and Zoho Payments could be another. */
export interface PaymentProvider {
  /** Not a secret. The customer's page needs it to open the payment window. */
  readonly publicKey: string;
  /** Asks for a payment of exactly this much. Returns the company's own order id. */
  createOrder(amountPaise: number, receipt: string): Promise<string>;
  /** Asks the company directly what was paid for one of its orders. */
  paymentsFor(providerOrderId: string): Promise<ProviderPayment[]>;
  /** Checks who sent a webhook. "forged" if the signature is wrong, null if it says nothing about a finished payment. */
  readEvent(body: Buffer, headers: Headers): PaymentEvent | "forged" | null;
}

/** pending: the bank has not answered yet. */
export type ProviderPayment = { id: string; amountPaise: number; state: "paid" | "pending" | "failed" };

export type PaymentEvent = { id: string | null; type: string; providerOrderId: string; paymentId: string; amountPaise: number };
