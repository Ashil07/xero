import { acceptFile, answer, badRequest, findOpenOrder, readBody } from "@/lib/upload-order";

/** The browser calls this when a file has arrived. The server checks it and adds it to the order. */
export function POST(request: Request) {
  return answer(async () => {
    const { path } = await readBody(request);
    const order = await findOpenOrder(request);
    if (typeof path !== "string" || !order) throw badRequest();
    await acceptFile(order, path);
    return Response.json({ ok: true });
  });
}
