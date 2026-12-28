// Pickup codes, as the customer shows them at the counter. No database here, so it is easy to test.

// The same letters the database uses for codes (private.set_pickup_code): no I, O, 0 or 1.
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Turns what staff typed into a code, ignoring spaces, small letters and the "· 3/12" part. Null if it cannot be one. */
export function readPickupCode(typed: unknown): string | null {
  if (typeof typed !== "string" || typed.length > 30) return null;
  const code = typed.split("·")[0]!.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== 4 || [...code].some((letter) => !LETTERS.includes(letter))) return null;
  return code;
}

/** What staff should do, for an order found by its code. */
export function pickupAdvice(stage: string, refundStatus: string): string {
  if (refundStatus === "requested") return "Money is being given back for this order. See Money to give back.";
  if (refundStatus === "failed") return "Giving the money back did not work. See Money to give back.";
  if (refundStatus === "done") return "The money for this order was given back.";
  switch (stage) {
    case "printed":
      return "Ready. Hand over the papers, then press Collected.";
    case "collected":
      return "Already collected.";
    case "printing":
      return "Still printing. Ask the customer to wait.";
    case "scheduled":
      return "Already paid online. Find this order under New orders, then press Accept: print now.";
    case "queued":
      return "Not printed yet.";
    case "awaiting_approval":
      return "Waiting for approval. Take the cash first.";
    case "failed":
    case "unsure":
      return "Check the paper on the dashboard first.";
    case "cancelled":
    case "expired":
      return "This order ended and was not printed for pickup.";
    default:
      return "This order is not ready.";
  }
}
