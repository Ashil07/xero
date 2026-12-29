import { newWebhookSecret } from "@/lib/payments/save-keys";
import { notSaved, readSave } from "@/lib/save-request";
import { saveMember } from "@/lib/shop-member";

/** Makes a new webhook secret for the signed-in owner to paste into Razorpay. It is shown only this once. */
export async function POST(request: Request) {
  const save = await readSave(request);
  if (save instanceof Response) return save;
  const who = await saveMember("owner");
  if (who instanceof Response) return who;
  try {
    const secret = await newWebhookSecret(who.member.shopId);
    if (!secret) return Response.json({ error: "Save your Razorpay keys first." }, { status: 409 });
    return Response.json({ secret }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("Making a webhook secret failed:", error instanceof Error ? error.message : "unknown error");
    return notSaved();
  }
}
