import { readOrder, settleByToken } from "@/lib/order-status";
import { ORDER_TOKEN_HEADER } from "@/lib/upload-api";
import { answer } from "@/lib/upload-order";

/** Like the status, but asks Razorpay first. The browser only asks: it is never believed about a payment. */
export function POST(request: Request) {
  return answer(async () => {
    const token = request.headers.get(ORDER_TOKEN_HEADER) ?? "";
    await settleByToken(token);
    const order = await readOrder(token);
    const headers = { "cache-control": "no-store" };
    if (!order) return Response.json({ code: "missing", message: "This order was not found." }, { status: 404, headers });
    return Response.json(order, { headers });
  });
}
