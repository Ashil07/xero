import { rupees } from "./money";

/**
 * coming: we or Razorpay are still working on it. sent: Razorpay sent it.
 * shop: the shop must hand it over. given: the shop did.
 */
export type RefundView = { state: "coming" | "sent" | "shop" | "given"; amountPaise: number; reference: string | null };

export type RefundRow = {
  provider: string;
  status: string;
  amount_paise: number;
  provider_refund_id: string | null;
  refund_problem: string | null;
};

/** What the customer needs to know about money that goes back. Null if there is none. */
export function refundView(payments: RefundRow[]): RefundView | null {
  const all = payments.filter(({ status }) => status === "refund_due" || status === "refunded").map((payment) => ({ payment, state: stateOf(payment) }));
  // If there are several, first show the one that the customer must act on.
  for (const state of ["shop", "coming", "sent", "given"] as const) {
    const these = all.filter((refund) => refund.state === state).map((refund) => refund.payment);
    if (these.length === 0) continue;
    const reference = state === "sent" ? these.map((payment) => payment.provider_refund_id).join(", ") : null;
    return { state, amountPaise: these.reduce((sum, payment) => sum + payment.amount_paise, 0), reference };
  }
  return null;
}

function stateOf({ provider, status, provider_refund_id: refundId, refund_problem: problem }: RefundRow): RefundView["state"] {
  if (status === "refunded") return refundId ? "sent" : "given";
  return provider === "cash" || problem === "failed" ? "shop" : "coming";
}

/** The words for it, always with the next step. */
export function refundMessage({ state, amountPaise }: RefundView, pickupCode: string): { title: string; text: string } {
  const amount = rupees(amountPaise);
  switch (state) {
    case "coming":
      return { title: `${amount} is going back to you`, text: "It returns to the account you paid from. You do not need to do anything. This page shows when it is sent." };
    case "sent":
      return { title: `${amount} was sent back to you`, text: "It returns to the account you paid from. Banks can take up to 12 working days. If it does not come, give your bank this number:" };
    case "shop":
      return { title: `Collect ${amount} at the counter`, text: `Show this page and the code ${pickupCode}. The shop gives you the money.` };
    case "given":
      return { title: `The shop gave you ${amount} back`, text: "If you did not get it, ask at the counter." };
  }
}
