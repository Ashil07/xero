import { findShop } from "@/lib/shops";
import {
  answer,
  badRequest,
  createOrder,
  createTicket,
  findOpenOrder,
  readBody,
  refused,
  removeFile,
  storedFiles,
} from "@/lib/upload-order";
import { checkSize, FILE_TYPES, WRONG_TYPE } from "@/lib/upload-rules";

/** Allows one file to be uploaded. The first file of a customer also creates the order. */
export function POST(request: Request) {
  return answer(async () => {
    const { shop: slug, size, type } = await readBody(request);
    if (typeof slug !== "string" || typeof size !== "number") throw badRequest();
    if (!FILE_TYPES.some((allowed) => allowed === type)) throw refused(WRONG_TYPE);

    let order = await findOpenOrder(request);
    // The size is only a claim here. It is checked again when the file has arrived.
    const others = order ? (await storedFiles(order.id)).map((file) => file.size) : [];
    const problem = checkSize(size, others);
    if (problem) throw refused(problem);

    if (!order) {
      const shop = await findShop(slug);
      if (!shop) throw badRequest();
      order = await createOrder(shop);
    }
    return Response.json(await createTicket(order), { status: 201, headers: { "cache-control": "no-store" } });
  });
}

/** Removes a file that the customer no longer wants to print. */
export function DELETE(request: Request) {
  return answer(async () => {
    const { path } = await readBody(request);
    const order = await findOpenOrder(request);
    if (typeof path !== "string" || !order) throw badRequest();
    await removeFile(order, path);
    return Response.json({ ok: true });
  });
}
