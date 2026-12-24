import { readSave } from "@/lib/save-request";
import { saveMember } from "@/lib/shop-member";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The shop gave money back by hand. Through refund_given_by_hand as the signed-in member, which allows it
 * for cash, and for an online payment only for the owner once Razorpay could not send it. Pressing twice is safe.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const save = await readSave(request);
  if (save instanceof Response) return save;
  const who = await saveMember("member");
  if (who instanceof Response) return who;

  const { id } = await params;
  const notFound = Response.json({ error: "This payment is not part of your shop. Reload the page." }, { status: 404 });
  if (!UUID.test(id)) return notFound;
  const { error } = await who.db.rpc("refund_given_by_hand", { p_payment_id: id });
  if (error?.code === "P0002") return notFound;
  if (error?.code === "42501") return Response.json({ error: "Only the shop owner can mark an online refund as given back." }, { status: 403 });
  if (error?.code === "23514") {
    return Response.json({ error: "Razorpay is still sending this money back, so it cannot be marked by hand. Reload the page." }, { status: 409 });
  }
  if (error) return Response.json({ error: "Not saved. Check the internet connection and try again." }, { status: 503 });
  return Response.json({ saved: true });
}
