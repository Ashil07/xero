import { priceOrder } from "@/lib/order-price";
import { answer, badRequest, findOpenOrder, readBody } from "@/lib/upload-order";

/** The price of an order with these settings. It saves nothing, so it can be asked after every change. */
export function POST(request: Request) {
  return answer(async () => {
    const { files, settings } = await readBody(request);
    const order = await findOpenOrder(request);
    if (!order) throw badRequest();
    const { quote } = await priceOrder(order, files, settings);
    return Response.json(quote, { headers: { "cache-control": "no-store" } });
  });
}
