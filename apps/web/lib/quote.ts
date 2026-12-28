import { parseOrderSettings, planSheets, priceLines, type MixedFileMode, type OrderSettings, type PriceLine, type Rate, type Result, type SheetPlan } from "@print-shop/shared";
import { tooManyPages } from "./order-pages";
import { findUnavailable } from "./settings-draft";
import type { ShopOptions } from "./shop-options";

/** What the customer pays for. All money is whole paise. */
/** The price, with a guess of how long the shop needs. */
export type QuoteAnswer = Quote & { waitMinutes: number | null };
export type Quote = { totalPaise: number; lines: PriceLine[]; sheetCount: number; pageCount: number };

type Shop = { options: ShopOptions; rates: Rate[]; mixedFileMode: MixedFileMode };

/** Works out the price from what the server knows. Only the settings come from the browser, and they are checked here. */
export function quoteOrder(
  input: unknown,
  pageCount: number,
  shop: Shop,
): Result<{ settings: OrderSettings; plan: SheetPlan; quote: Quote }> {
  const fail = (error: string) => ({ ok: false, error }) as const;
  const tooMany = tooManyPages(pageCount);
  if (tooMany) return fail(tooMany);
  const parsed = parseOrderSettings(input, pageCount);
  if (!parsed.ok) return parsed;
  // Nothing of ours is printed on the customer's papers. The database then keeps a paid online order
  // waiting until the shop knows that the customer is at the counter, so papers are not mixed up.
  const settings: OrderSettings = { ...parsed.value, marginCode: false };
  const unavailable = findUnavailable(settings, shop.options);
  if (unavailable) return fail(unavailable.error);

  const plan = planSheets(settings, pageCount);
  const lines = priceLines(plan, shop.mixedFileMode, shop.rates);
  const total = lines.reduce((sum, line) => sum + line.totalPaise, 0);
  return { ok: true, value: { settings, plan, quote: { totalPaise: total, lines, sheetCount: plan.sheetCount, pageCount } } };
}
