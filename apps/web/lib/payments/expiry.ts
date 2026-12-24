/** How long an order may wait after its 15 minutes, while a bank or Razorpay has not answered. */
const GRACE_MS = 15 * 60_000;

/**
 * Whether an unpaid online order is over. Razorpay was asked just before this. If it did not answer,
 * or a payment is still on its way, waiting a little saves the customer a refund.
 */
export function isOver(expiresAt: string, unsettled: boolean, now: Date): boolean {
  const overdue = now.getTime() - Date.parse(expiresAt);
  return overdue >= (unsettled ? GRACE_MS : 0);
}
