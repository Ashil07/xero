import { LIMITS } from "@print-shop/shared";
import type { PageSize } from "./layout";
import type { UploadItem } from "./upload-queue";

/** Where a page of the whole order comes from. */
export type PageSource = { fileId: string; page: number };
export type OrderPages = {
  sizes: PageSize[];
  sources: PageSource[];
  /** The first and last page number of each file. */
  ranges: Map<string, { first: number; last: number }>;
};

/** Joins the files into one long document, in the order they were chosen. Null while a file is still being read. */
export function joinPages(items: UploadItem[]): OrderPages | null {
  const result: OrderPages = { sizes: [], sources: [], ranges: new Map() };
  for (const item of items) {
    if (item.state === "failed") continue;
    if (!item.pages) return null;
    const first = result.sizes.length + 1;
    item.pages.forEach((size, index) => {
      result.sizes.push(size);
      result.sources.push({ fileId: item.id, page: index + 1 });
    });
    result.ranges.set(item.id, { first, last: result.sizes.length });
  }
  return result;
}

export function tooManyPages(count: number): string | null {
  if (count <= LIMITS.pages) return null;
  return `This order has ${count} pages, and the limit is ${LIMITS.pages}. Remove a file, or split a long one into two orders.`;
}
