import { startPayment } from "@/lib/payments/start";
import { ORDER_TOKEN_HEADER } from "@/lib/upload-api";
import { answer } from "@/lib/upload-order";

/** Gives the page what it needs to open Razorpay's payment window. The ticket is null if there is nothing to pay. */
export function POST(request: Request) {
  return answer(async () => {
    const ticket = await startPayment(request.headers.get(ORDER_TOKEN_HEADER) ?? "");
    return Response.json({ ticket }, { headers: { "cache-control": "no-store" } });
  });
}
