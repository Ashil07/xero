/** What we need from a payment company. Razorpay is the first one, and Zoho Payments could be another. */
export interface PaymentProvider {
  /** Not a secret. The customer's page needs it to open the payment window. */
  readonly publicKey: string;
  /** Asks for a payment of exactly this much. Returns the company's own order id. */
  createOrder(amountPaise: number, receipt: string): Promise<string>;
  /** Asks the company directly what was paid for one of its orders. */
  paymentsFor(providerOrderId: string): Promise<ProviderPayment[]>;
  /** Every refund of a payment, also those that someone made by hand. */
  refundsFor(paymentId: string): Promise<ProviderRefund[]>;
  /** Sends money back. The company refuses the same receipt twice for one payment. */
  refund(paymentId: string, amountPaise: number, receipt: string): Promise<void>;
  /** Checks who sent a webhook. "forged" if the signature is wrong, null if it says nothing about a finished payment. */
  readEvent(body: Buffer, headers: Headers): PaymentEvent | "forged" | null;
}

/** pending: the bank has not answered yet. */
export type ProviderPayment = { id: string; amountPaise: number; state: "paid" | "pending" | "failed" };

/** pending: accepted, but the money has not been sent yet. */
export type ProviderRefund = { id: string; amountPaise: number; state: "done" | "pending" | "failed" };

/** The company answered, and said no. */
export class RefusedError extends Error {
  constructor(
    message: string,
    /** The shop's account does not hold enough money for a refund. */
    readonly lowBalance: boolean,
  ) {
    super(message);
  }
}

export type PaymentEvent = { id: string | null; type: string; providerOrderId: string; paymentId: string; amountPaise: number };
