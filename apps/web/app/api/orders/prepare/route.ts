import { prepareOrder } from "@/lib/prepare-order";
import { answer, badRequest, findOpenOrder, readBody } from "@/lib/upload-order";

/** Large files take a while to download and put together. */
export const maxDuration = 60;

/** Makes the final PDF, and saves it with the price that the server works out here. */
export function POST(request: Request) {
  return answer(async () => {
    const { files, settings } = await readBody(request);
    const order = await findOpenOrder(request);
    if (!order) throw badRequest();
    return Response.json(await prepareOrder(order, files, settings), { headers: { "cache-control": "no-store" } });
  });
}
