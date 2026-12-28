import { fillSheets, isAlone, parsePageRange, type OrderSettings } from "@print-shop/shared";

// Decides where every page goes on the paper. The preview draws from this, and so does the
// print-ready PDF, so both always show the same thing. All sizes are in points (72 per inch).

const MM = 72 / 25.4;
const A4 = { short: 210 * MM, long: 297 * MM };

/** Most printers cannot print right up to the edge. Change these after testing on a real printer. */
export const EDGE_MARGIN = 5 * MM;
/** Room for the pickup code below the pages. */
export const CODE_MARGIN = 10 * MM;
const GAP = 5 * MM;

/** A page's size the way a reader shows it, after the file's own rotation. */
export type PageSize = { width: number; height: number };
export type Turn = OrderSettings["rotate"];
export type Box = { x: number; y: number; width: number; height: number };

/** One page on a side. The box is measured from the top left, and holds the page after turning it. */
export type PlacedPage = Box & { page: number; turn: Turn };
export type Side = {
  /** A4, upright or on its side. */
  width: number;
  height: number;
  pages: PlacedPage[];
  /** If any page on a side is colour, the whole side is printed and charged as colour. */
  colour: boolean;
  /** Sheet number within one copy, from 1. */
  sheet: number;
  back: boolean;
  /** Middle of the pickup code, or null if the customer turned it off. */
  code: { x: number; y: number } | null;
};

/** The sides of one copy. Pages are numbered from 1 through all of the order's files. */
export function layoutSides(settings: OrderSettings, sizes: PageSize[]): Side[] {
  const range = parsePageRange(settings.pageRange, sizes.length);
  if (!range.ok) throw new Error(range.error);
  const { colour, pagesPerSide, rotate } = settings;

  const printed: { side: Side; alone: boolean }[] = [];
  for (let first = 0; first < range.value.length; first += pagesPerSide) {
    const pages = range.value.slice(first, first + pagesPerSide).map((page) => ({ page, size: turned(sizes[page - 1]!, rotate) }));
    const upright = arrange(pages, settings, A4.short, A4.long);
    const onItsSide = arrange(pages, settings, A4.long, A4.short);
    // The way round that prints the pages larger. Upright if both are the same.
    const best = onItsSide.scale > upright.scale * 1.001 ? onItsSide : upright;
    const side: Side = {
      width: best.width,
      height: best.height,
      pages: best.pages,
      colour: colour.mode === "colour" || (colour.mode === "selected" && pages.some(({ page }) => colour.pages.includes(page))),
      sheet: 0, // Filled in below.
      back: false,
      code: settings.marginCode ? { x: best.width / 2, y: best.height - CODE_MARGIN / 2 } : null,
    };
    printed.push({ side, alone: isAlone(settings, pages.map(({ page }) => page)) });
  }
  return fillSheets(printed, settings.sides).flatMap((sheet, i) =>
    sheet.map(({ side }, j) => ({ ...side, sheet: i + 1, back: j === 1 })),
  );
}

function arrange(pages: { page: number; size: PageSize }[], settings: OrderSettings, width: number, height: number) {
  const landscape = width > height;
  const columns = settings.pagesPerSide === 4 || (settings.pagesPerSide === 2 && landscape) ? 2 : 1;
  const rows = settings.pagesPerSide / columns;
  const bottom = settings.marginCode ? CODE_MARGIN : EDGE_MARGIN;
  const slot = {
    width: (width - 2 * EDGE_MARGIN - (columns - 1) * GAP) / columns,
    height: (height - EDGE_MARGIN - bottom - (rows - 1) * GAP) / rows,
  };

  let total = 0;
  const placed = pages.map(({ page, size }, index): PlacedPage => {
    const scale = Math.min(slot.width / size.width, slot.height / size.height);
    total += scale;
    const box = { width: size.width * scale, height: size.height * scale };
    return {
      page,
      turn: settings.rotate,
      x: EDGE_MARGIN + (index % columns) * (slot.width + GAP) + (slot.width - box.width) / 2,
      y: EDGE_MARGIN + Math.floor(index / columns) * (slot.height + GAP) + (slot.height - box.height) / 2,
      ...box,
    };
  });
  return { width, height, pages: placed, scale: total };
}

function turned(size: PageSize, turn: Turn): PageSize {
  return turn === 90 || turn === 270 ? { width: size.height, height: size.width } : size;
}
