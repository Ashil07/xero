import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { FileProblem } from "./file-problem";
import { priceOrder } from "./order-price";
import { printReadyPdf } from "./place-pages";
import type { QuoteAnswer } from "./quote";
import { serverDb } from "./server-db";
import { FILE_BUCKET_NAME } from "./upload-api";
import { closed, deleteStored, downloadFile, refused, type OpenOrder } from "./upload-order";

/** The same limit as the storage bucket. */
const MAX_PDF_BYTES = 50 * 1024 * 1024;

/**
 * Makes the print-ready PDF and saves it together with its price. Can be called again until the order
 * is locked. Saves nothing if the price is not the one that the customer saw.
 */
export async function prepareOrder(
  order: OpenOrder,
  paths: unknown,
  input: unknown,
  seenPaise: number,
): Promise<{ saved: boolean; quote: QuoteAnswer }> {
  const db = serverDb();
  const { settings, plan, quote, files } = await priceOrder(order, paths, input);
  if (quote.totalPaise !== seenPaise) return { saved: false, quote };
  const found = await db.from("orders").select("pickup_code").eq("id", order.id).single();
  if (found.error) throw new Error(`Could not read the order (${found.error.code}).`);

  const sources = await Promise.all(files.map(async ({ path, type }) => ({ type, bytes: await downloadFile(path) })));
  const pdf = await printReadyPdf(sources, settings, found.data.pickup_code).catch((error: unknown) => {
    throw error instanceof FileProblem ? refused(error.message) : new Error("Could not make the print-ready PDF.");
  });
  if (pdf.length > MAX_PDF_BYTES) throw refused("This order is too large to print. Remove a file, and put it in a new order.");

  const pdfPath = `${order.id}/${randomUUID()}.pdf`;
  const upload = await db.storage.from(FILE_BUCKET_NAME).upload(pdfPath, pdf, { contentType: "application/pdf" });
  if (upload.error) throw new Error(`Could not store the print-ready PDF (${upload.error.name}).`);

  const saved = await db.rpc("save_print_plan", {
    p_order_id: order.id,
    p_files: files.map((file) => file.path),
    p_print_ready_path: pdfPath,
    p_sha256: createHash("sha256").update(pdf).digest("hex"),
    p_settings: settings,
    p_double_sided: settings.sides === "double",
    p_margin_code: settings.marginCode,
    p_sheet_count: plan.sheetCount,
    p_colour_sheets: plan.colourSheets,
    p_total_paise: quote.totalPaise,
  });
  if (saved.error) {
    await deleteStored([pdfPath]);
    if (saved.error.code === "23514") throw closed();
    if (saved.error.code === "P0002") throw refused("One of your files is not ready. Remove it, then choose it again.");
    throw new Error(`Could not save the order (${saved.error.code}).`);
  }
  const unused = saved.data as string[];
  if (unused.length > 0) await deleteStored(unused);
  return { saved: true, quote };
}
