// Money that must go back to a customer, in words for the shop. No database here, so it is easy to test.
// Our server sends online refunds through Razorpay. The shop only acts when the money must be given back by hand.

export type RefundProblem = "no_account" | "no_answer" | "low_balance" | "refused" | "failed";
export type DueRefund = { provider: string; problem: string | null };

/** What the shop should do, from Ashil's table in CUSTOMER_PROGRESS.md. */
export function refundAdvice(refund: DueRefund): string {
  if (refund.provider === "cash") return "Give the cash back, then press Money given back.";
  switch (refund.problem as RefundProblem | null) {
    case "low_balance":
      return "The Razorpay balance is too low. Add money to the Razorpay account. We try again every 5 minutes.";
    case "no_account":
      return "The Razorpay keys are missing. Enter them again. We try again every 5 minutes.";
    case "refused":
      return "Razorpay refused. Check that the keys belong to the account that took the payment.";
    case "no_answer":
      return "Razorpay did not answer. Nothing to do: we try again every 5 minutes.";
    case "failed":
      return "Razorpay cannot send it. The owner returns the money another way, then presses Money given back.";
    default:
      return "Nothing to do: the money goes back through Razorpay within a few minutes.";
  }
}

/**
 * Whether this person may press "Money given back". The database checks this again.
 * Cash: anyone at the shop. Online: only the owner, and only once Razorpay could not send it,
 * so that the customer is never paid twice.
 */
export function mayMarkReturned(refund: DueRefund, isOwner: boolean): boolean {
  if (refund.provider === "cash") return true;
  return isOwner && refund.problem === "failed";
}

/** The question before the owner gives money back for a printed order. Cash comes from the counter, not Razorpay. */
export function refundQuestion(order: { cash: boolean; total: string; number: number }): string {
  if (order.cash) return `Give ${order.total} back for order #${order.number}? Hand the customer ${order.total} in cash from the counter, then press Money given back.`;
  return `Give ${order.total} back for order #${order.number}? It goes back to the customer through Razorpay within a few minutes.`;
}
