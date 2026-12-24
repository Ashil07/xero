import { placeCashOrder } from "@/lib/cash-order";
import { answer, readBody } from "@/lib/upload-order";

/** Large files take a while to download and put together. */
export const maxDuration = 60;

/** Makes the final PDF, locks it with the server's own price, and asks the shop to take the cash. */
export function POST(request: Request) {
  return answer(async () => Response.json(await placeCashOrder(request, await readBody(request)), { headers: { "cache-control": "no-store" } }));
}
