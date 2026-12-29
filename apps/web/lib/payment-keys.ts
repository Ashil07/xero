// Reads the Razorpay keys that a shop owner types. No database here, so it is easy to test.
import type { Result } from "@print-shop/shared";

export type PaymentKeys = { keyId: string; keySecret: string };

/** Never puts what was typed in a message, because it could be the secret. */
export function parsePaymentKeys(body: unknown): Result<PaymentKeys> {
  const fail = (error: string) => ({ ok: false, error }) as const;
  const row = body as { keyId?: unknown; keySecret?: unknown } | null;
  if (typeof row?.keyId !== "string" || typeof row.keySecret !== "string") return fail("Enter the Key Id and the Key Secret.");
  // Copying often takes a space or a new line along.
  const keyId = row.keyId.trim();
  const keySecret = row.keySecret.trim();

  if (!keyId || !keySecret) return fail("Enter the Key Id and the Key Secret.");
  if (keySecret.startsWith("rzp_")) return fail("The Key Secret box has a Key Id in it. The Key Secret does not start with rzp_.");
  if (keyId.startsWith("rzp_live_")) return fail("Real payments are not possible yet. Switch Razorpay to Test Mode and use those keys. They start with rzp_test_.");
  if (!/^rzp_test_[A-Za-z0-9]{1,50}$/.test(keyId)) return fail("The Key Id is not complete. It starts with rzp_test_, with no spaces.");
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(keySecret)) return fail("The Key Secret is not complete. Copy it again, with no spaces.");
  return { ok: true, value: { keyId, keySecret } };
}
