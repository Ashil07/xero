import { parseOrderSettings, parsePageRange, type OrderSettings, type Result } from "@print-shop/shared";
import type { ShopOptions } from "./shop-options";

/** The settings as they stand in the form. Text the customer is still typing can be wrong. */
export type SettingsDraft = Omit<OrderSettings, "copies" | "colour"> & {
  copies: string;
  colourMode: OrderSettings["colour"]["mode"];
  /** For example "1, 4-6". Used only when colourMode is "selected". */
  colourPages: string;
};

export const FIRST_DRAFT: SettingsDraft = {
  pagesPerSide: 1,
  rotate: 0,
  pageRange: "",
  copies: "1",
  sides: "single",
  colourMode: "bw",
  colourPages: "",
  marginCode: true,
};

export type DraftField = "pageRange" | "copies" | "colour" | "sides";
export type DraftResult = { ok: true; value: OrderSettings } | { ok: false; field: DraftField; error: string };

/** Checks the form. The server checks the result again, together with the price. */
export function readDraft(draft: SettingsDraft, pageCount: number, options: ShopOptions): DraftResult {
  const fail = (field: DraftField, error: string): DraftResult => ({ ok: false, field, error });
  const { copies, colourMode, colourPages, ...rest } = draft;

  const range = parsePageRange(draft.pageRange, pageCount);
  if (!range.ok) return fail("pageRange", range.error);

  let colour: OrderSettings["colour"];
  if (colourMode === "selected") {
    if (colourPages.trim() === "") return fail("colour", "Write which pages to print in colour.");
    const pages = parsePageRange(colourPages, pageCount);
    if (!pages.ok) return fail("colour", pages.error);
    colour = { mode: "selected", pages: pages.value };
  } else {
    colour = { mode: colourMode };
  }

  const unavailable = findUnavailable(colourMode, draft.sides, options);
  if (unavailable) return fail(unavailable.field, unavailable.error);

  // Everything else comes from buttons, so only the copies can still be wrong.
  const settings: Result<OrderSettings> = parseOrderSettings(
    { ...rest, copies: /^\d{1,4}$/.test(copies.trim()) ? Number(copies) : null, colour },
    pageCount,
  );
  return settings.ok ? settings : fail("copies", settings.error);
}

/** Printers can go off while the page is open. The choice is kept, so the customer decides what to change. */
export function findUnavailable(mode: SettingsDraft["colourMode"], sides: OrderSettings["sides"], options: ShopOptions) {
  const kinds = mode === "selected" ? (["colour", "bw"] as const) : ([mode] as const);
  if (kinds.every((kind) => options[kind][sides])) return null;
  const otherSide = sides === "single" ? "double" : "single";
  if (sides === "double" && kinds.every((kind) => options[kind][otherSide])) {
    return { field: "sides" as const, error: "This shop cannot print this on both sides right now. Choose one side." };
  }
  if (mode === "bw") return { field: "colour" as const, error: "This shop cannot take orders here yet. Ask at the counter." };
  return { field: "colour" as const, error: "Colour is not available right now. Choose black and white, or ask at the counter." };
}
