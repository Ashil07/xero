import "server-only";
import type { MixedFileMode } from "@print-shop/shared";
import { quoteOrder, type QuoteAnswer } from "./quote";
import { readWait } from "./read-wait";
import { serverDb } from "./server-db";
import { readPrinting } from "./shops";
import { badRequest, refused, type OpenOrder } from "./upload-order";
import { MAX_FILES, type FileType } from "./upload-rules";

/** Prices the chosen files of an order. The page counts are the ones our server made when each file arrived. */
export async function priceOrder(order: OpenOrder, paths: unknown, settings: unknown) {
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_FILES) throw badRequest();
  if (!paths.every((path) => typeof path === "string") || new Set(paths).size !== paths.length) throw badRequest();

  const db = serverDb();
  const [rows, found] = await Promise.all([
    db.from("order_files").select("id, storage_path, mime_type, page_count").eq("order_id", order.id).is("deleted_at", null),
    db.from("orders").select("shop_id, mixed_file_mode").eq("id", order.id).single(),
  ]);
  const failed = rows.error ?? found.error;
  if (failed) throw new Error(`Could not read the order (${failed.code}).`);

  // In the order the customer chose them, because the pages are numbered through all files.
  const files = paths.map((path) => rows.data!.find((row) => row.storage_path === path));
  if (!files.every((file) => file?.page_count)) throw refused("One of your files is not ready. Remove it, then choose it again.");
  const pageCount = files.reduce((sum, file) => sum + file!.page_count, 0);

  const { options, rates } = await readPrinting(found.data!.shop_id);
  const result = quoteOrder(settings, pageCount, { options, rates, mixedFileMode: found.data!.mixed_file_mode as MixedFileMode });
  if (!result.ok) throw refused(result.error);
  const waitMinutes = await readWait(found.data!.shop_id, {
    ...result.value.plan,
    doubleSided: result.value.settings.sides === "double",
    mixedFileMode: found.data!.mixed_file_mode,
  });
  const quote: QuoteAnswer = { ...result.value.quote, waitMinutes };
  return { ...result.value, quote, files: files.map((file) => ({ path: file!.storage_path as string, type: file!.mime_type as FileType })) };
}
