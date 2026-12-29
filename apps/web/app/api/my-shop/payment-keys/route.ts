import { parsePaymentKeys } from "@/lib/payment-keys";
import { saveKeys, type SaveKeysResult } from "@/lib/payments/save-keys";
import { readSave } from "@/lib/save-request";
import { saveMember } from "@/lib/shop-member";

const REFUSED: Record<Exclude<SaveKeysResult, "saved">, string> = {
  wrong_keys: "Razorpay does not accept these keys, so nothing was saved. Copy both again. If you limited them to server IP addresses, make new keys without that.",
  other_account:
    "These keys belong to another Razorpay account, so nothing was saved. This shop has already used its account for online payments, and refunds can only come from there. Use keys from that account.",
  changed: "Someone else changed the keys just now, so nothing was saved. Reload the page and look again.",
};

/** Checks the signed-in owner's Razorpay keys with Razorpay and saves them. Never sends a key back. */
export async function POST(request: Request) {
  const save = await readSave(request);
  if (save instanceof Response) return save;
  const who = await saveMember("owner");
  if (who instanceof Response) return who;

  const keys = parsePaymentKeys(save.body);
  if (!keys.ok) return Response.json({ error: keys.error }, { status: 400 });
  try {
    const result = await saveKeys(who.member.shopId, keys.value);
    if (result !== "saved") return Response.json({ error: REFUSED[result] }, { status: 409 });
    return Response.json({ saved: true });
  } catch (error) {
    console.error("Saving payment keys failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "Razorpay could not be reached, so nothing was saved. Try again in a minute." }, { status: 503 });
  }
}
