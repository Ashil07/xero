// One line about an order for the dashboard: pages, copies, sides, colour, amount and how it is paid.
// No database here, so it is easy to test.
import { parsePageRange, type OrderSettings } from "@print-shop/shared";
import { rupees } from "./money";

export type FileRow = { page_count: number | null; deleted_at: string | null };

/**
 * The pages in the order's files. A file deleted before the order was paid was removed by the customer and is
 * not part of it. A file deleted later was deleted by the cleanup, and still counts.
 */
export function orderPageCount(files: FileRow[], paidAt: string | null): number {
  return files
    .filter((file) => file.deleted_at === null || (paidAt !== null && Date.parse(file.deleted_at) >= Date.parse(paidAt)))
    .reduce((sum, file) => sum + (file.page_count ?? 0), 0);
}

export type DetailsInput = {
  settings: OrderSettings | null;
  pageCount: number;
  sheetCount: number;
  colourSheets: number[];
  totalPaise: number;
  paymentMethod: string | null;
};

/** For example: "3 pages · 2 copies · both sides · colour on 1 of 4 sheets · ₹24.00 · cash". */
export function orderDetails(order: DetailsInput): string {
  const parts: string[] = [];
  const settings = order.settings;
  if (settings && order.pageCount > 0) {
    const chosen = parsePageRange(settings.pageRange ?? "", order.pageCount);
    const pages = chosen.ok ? chosen.value.length : order.pageCount;
    parts.push(pages === 1 ? "1 page" : `${pages} pages`);
  }
  const copies = settings?.copies ?? 1;
  parts.push(copies === 1 ? "1 copy" : `${copies} copies`);
  parts.push(settings?.sides === "double" ? "both sides" : "one side");
  const colour = new Set(order.colourSheets).size;
  if (colour === 0) parts.push("black and white");
  else if (colour >= order.sheetCount) parts.push("colour");
  else parts.push(`colour on ${colour} of ${order.sheetCount} sheets`);
  parts.push(rupees(order.totalPaise));
  parts.push(order.paymentMethod === "cash" ? "cash" : "paid online");
  return parts.join(" · ");
}
