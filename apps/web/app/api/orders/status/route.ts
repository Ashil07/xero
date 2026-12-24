import { readOrder } from "@/lib/order-status";
import { ORDER_TOKEN_HEADER } from "@/lib/upload-api";
import { answer } from "@/lib/upload-order";

/** The customer's status page asks for this every few seconds. */
export function GET(request: Request) {
  return answer(async () => {
    const order = await readOrder(request.headers.get(ORDER_TOKEN_HEADER) ?? "");
    const headers = { "cache-control": "no-store" };
    if (!order) return Response.json({ code: "missing", message: "This order was not found." }, { status: 404, headers });
    return Response.json(order, { headers });
  });
}
