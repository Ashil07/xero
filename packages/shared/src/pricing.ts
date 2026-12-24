import { parsePageRange, type MixedFileMode, type OrderSettings, type Sides } from "./settings.ts";

/** Rates in paise per printed side. bw_in_mixed is optional. */
export type RateKind = "bw" | "colour" | "bw_in_mixed";
export type Rate = { kind: RateKind; sides: Sides; pricePaise: number };

export type SheetPlan = {
  /** Sheets across all copies. Sheets are numbered from 1, copy after copy. */
  sheetCount: number;
  /** Sheets with colour on at least one side. */
  colourSheets: number[];
  /** Printed sides across all copies. Blank backs are not counted. */
  bwSides: number;
  colourSides: number;
};

/** Works out the sheets. The settings must already have passed parseOrderSettings. */
export function planSheets(settings: OrderSettings, pageCount: number): SheetPlan {
  const range = parsePageRange(settings.pageRange, pageCount);
  if (!range.ok) throw new Error(range.error);
  const { colour } = settings;
  const isColour = (page: number) =>
    colour.mode === "colour" || (colour.mode === "selected" && colour.pages.includes(page));

  // A side counts as colour if any page on it is colour.
  const sides = chunk(range.value, settings.pagesPerSide).map((pages) => pages.some(isColour));
  const sheets = chunk(sides, settings.sides === "double" ? 2 : 1).map((sheet) => sheet.some(Boolean));

  const colourSheets: number[] = [];
  for (let copy = 0; copy < settings.copies; copy++) {
    sheets.forEach((hasColour, i) => {
      if (hasColour) colourSheets.push(copy * sheets.length + i + 1);
    });
  }
  const colourSides = sides.filter(Boolean).length;
  return {
    sheetCount: sheets.length * settings.copies,
    colourSheets,
    bwSides: (sides.length - colourSides) * settings.copies,
    colourSides: colourSides * settings.copies,
  };
}

/** The total in paise. Throws if the shop has not set a rate that the order needs. */
export function totalPaise(plan: SheetPlan, sides: Sides, mixedFileMode: MixedFileMode, rates: Rate[]): number {
  const find = (kind: RateKind) => rates.find((rate) => rate.kind === kind && rate.sides === sides)?.pricePaise;
  const price = (count: number, rate: number | undefined, name: string) => {
    if (count === 0) return 0;
    if (rate === undefined) throw new Error(`The shop has no ${name} rate for ${sides}-sided printing.`);
    return count * rate;
  };

  const onColourPrinter = plan.colourSides > 0 && mixedFileMode === "colour_printer";
  const bwRate = (onColourPrinter ? find("bw_in_mixed") : undefined) ?? find("bw");
  const total = price(plan.bwSides, bwRate, "black and white") + price(plan.colourSides, find("colour"), "colour");
  if (!Number.isSafeInteger(total) || total < 0) throw new Error("Rates must be whole paise.");
  return total;
}

function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}
