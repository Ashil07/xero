import { parsePageRange, type MixedFileMode, type OrderSettings, type Sides } from "./settings.ts";

/** Rates in paise per printed side. bw_in_mixed is optional. */
export type RateKind = "bw" | "colour" | "bw_in_mixed";
export type Rate = { kind: RateKind; sides: Sides; pricePaise: number };

export type SheetPlan = {
  /** Sheets across all copies. Sheets are numbered from 1, copy after copy. */
  sheetCount: number;
  /** Sheets with colour on at least one side. */
  colourSheets: number[];
  /** Printed sides across all copies, by the rate they are charged at. Blank backs are not counted. */
  bwSides: Record<Sides, number>;
  colourSides: Record<Sides, number>;
};

/** Works out the sheets. The settings must already have passed parseOrderSettings. */
export function planSheets(settings: OrderSettings, pageCount: number): SheetPlan {
  const range = parsePageRange(settings.pageRange, pageCount);
  if (!range.ok) throw new Error(range.error);
  const { colour } = settings;
  const isColour = (page: number) =>
    colour.mode === "colour" || (colour.mode === "selected" && colour.pages.includes(page));

  // A side counts as colour if any page on it is colour.
  const sides = chunk(range.value, settings.pagesPerSide).map((pages) => ({
    colour: pages.some(isColour),
    alone: isAlone(settings, pages),
  }));
  const sheets = fillSheets(sides, settings.sides);

  const colourSheets: number[] = [];
  for (let copy = 0; copy < settings.copies; copy++) {
    sheets.forEach((sheet, i) => {
      if (sheet.some((side) => side.colour)) colourSheets.push(copy * sheets.length + i + 1);
    });
  }
  const count = (isColourSide: boolean, rate: Sides) =>
    sides.filter((side) => side.colour === isColourSide && (side.alone ? "single" : settings.sides) === rate).length * settings.copies;
  return {
    sheetCount: sheets.length * settings.copies,
    colourSheets,
    bwSides: { single: count(false, "single"), double: count(false, "double") },
    colourSides: { single: count(true, "single"), double: count(true, "double") },
  };
}

/** A side prints alone on its sheet if any page on it was chosen for that. */
export function isAlone(settings: OrderSettings, pages: number[]): boolean {
  return pages.some((page) => settings.oneSidePages.includes(page));
}

/** Puts the printed sides of one copy on sheets, one or two on each, in order. */
export function fillSheets<T extends { alone: boolean }>(printed: T[], sides: Sides): T[][] {
  const sheets: T[][] = [];
  for (const side of printed) {
    const last = sheets.at(-1);
    if (sides === "double" && last?.length === 1 && !last[0]!.alone && !side.alone) last.push(side);
    else sheets.push([side]);
  }
  return sheets;
}

/** One part of the price: some printed sides that cost the same each. */
export type PriceLine = { kind: "bw" | "colour"; rate: Sides; sides: number; ratePaise: number; totalPaise: number };

/** The parts of the price. Throws if the shop has not set a rate that the order needs. */
export function priceLines(plan: SheetPlan, mixedFileMode: MixedFileMode, rates: Rate[]): PriceLine[] {
  const find = (kind: RateKind, sides: Sides) => rates.find((rate) => rate.kind === kind && rate.sides === sides)?.pricePaise;
  const onColourPrinter = plan.colourSides.single + plan.colourSides.double > 0 && mixedFileMode === "colour_printer";

  const lines: PriceLine[] = [];
  for (const kind of ["bw", "colour"] as const)
    for (const rate of ["single", "double"] as const) {
      const sides = (kind === "bw" ? plan.bwSides : plan.colourSides)[rate];
      if (sides === 0) continue;
      const ratePaise = (kind === "bw" && onColourPrinter ? find("bw_in_mixed", rate) : undefined) ?? find(kind, rate);
      if (ratePaise === undefined) {
        throw new Error(`The shop has no ${kind === "bw" ? "black and white" : "colour"} rate for ${rate}-sided printing.`);
      }
      const total = sides * ratePaise;
      if (!Number.isSafeInteger(ratePaise) || !Number.isSafeInteger(total) || total < 0) throw new Error("Rates must be whole paise.");
      lines.push({ kind, rate, sides, ratePaise, totalPaise: total });
    }
  return lines;
}

/** The total in paise. */
export function totalPaise(plan: SheetPlan, mixedFileMode: MixedFileMode, rates: Rate[]): number {
  return priceLines(plan, mixedFileMode, rates).reduce((sum, line) => sum + line.totalPaise, 0);
}

function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}
