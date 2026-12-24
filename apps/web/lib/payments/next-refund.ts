import type { ProviderRefund } from "./provider";

export type RefundStep =
  | { do: "save"; state: "done" | "pending" | "failed"; refundId: string }
  | { do: "send"; amountPaise: number };

/**
 * What to do for a payment that must go back, from the refunds that the payment company already has.
 * A refund is sent only if none exists. Someone at the shop may have made one by hand, even for a part.
 */
export function nextRefundStep(amountPaise: number, refunds: ProviderRefund[]): RefundStep {
  const good = refunds.filter((refund) => refund.state !== "failed");
  const returned = good.reduce((sum, refund) => sum + refund.amountPaise, 0);
  if (returned >= amountPaise) {
    const pending = good.find((refund) => refund.state === "pending");
    return { do: "save", state: pending ? "pending" : "done", refundId: (pending ?? good[0]!).id };
  }
  // Trying a failed refund again by itself is not safe, because nobody knows why the bank refused it.
  const failed = refunds.find((refund) => refund.state === "failed");
  if (failed) return { do: "save", state: "failed", refundId: failed.id };
  return { do: "send", amountPaise: amountPaise - returned };
}
