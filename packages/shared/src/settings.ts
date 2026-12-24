export const LIMITS = { fileBytes: 25 * 1024 * 1024, pages: 200, copies: 100 } as const;

export type Sides = "single" | "double";
export type MixedFileMode = "colour_printer" | "split";

export type OrderSettings = {
  pagesPerSide: 1 | 2 | 4;
  rotate: 0 | 90 | 180 | 270;
  /** For example "1-3, 7". Empty means every page. */
  pageRange: string;
  copies: number;
  sides: Sides;
  /** Pages that print alone on their sheet in a both-sides order, such as a cover. Otherwise empty. */
  oneSidePages: number[];
  colour: { mode: "bw" } | { mode: "colour" } | { mode: "selected"; pages: number[] };
  /** Print the small pickup code in the bottom margin. */
  marginCode: boolean;
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const fail = (error: string) => ({ ok: false, error }) as const;

/** Turns "1-3, 7" into [1, 2, 3, 7]. Pages always come out in order, once each. */
export function parsePageRange(text: string, pageCount: number): Result<number[]> {
  const everyPage = Array.from({ length: pageCount }, (_, i) => i + 1);
  if (text.trim() === "") return { ok: true, value: everyPage };

  const chosen = new Set<number>();
  for (const part of text.split(",")) {
    const match = /^\s*(\d{1,5})\s*(?:-\s*(\d{1,5})\s*)?$/.exec(part);
    if (!match) return fail('Write pages like "1-3, 7".');
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first < 1 || last < first || last > pageCount) return fail(`Choose pages between 1 and ${pageCount}.`);
    for (let page = first; page <= last; page++) chosen.add(page);
  }
  return { ok: true, value: everyPage.filter((page) => chosen.has(page)) };
}

/** Checks settings sent by a browser. Anything unexpected is refused, not corrected. */
export function parseOrderSettings(input: unknown, pageCount: number): Result<OrderSettings> {
  if (typeof input !== "object" || input === null) return fail("Settings are missing.");
  const s = input as Record<string, unknown>;

  if (s.pagesPerSide !== 1 && s.pagesPerSide !== 2 && s.pagesPerSide !== 4) return fail("Choose 1, 2 or 4 pages per side.");
  if (s.rotate !== 0 && s.rotate !== 90 && s.rotate !== 180 && s.rotate !== 270) return fail("Choose a valid rotation.");
  if (typeof s.pageRange !== "string" || s.pageRange.length > 500) return fail("Choose a valid page range.");
  const range = parsePageRange(s.pageRange, pageCount);
  if (!range.ok) return range;
  if (typeof s.copies !== "number" || !Number.isInteger(s.copies) || s.copies < 1 || s.copies > LIMITS.copies) {
    return fail(`Choose between 1 and ${LIMITS.copies} copies.`);
  }
  if (s.sides !== "single" && s.sides !== "double") return fail("Choose one or both sides.");
  const oneSidePages = parsePages(s.oneSidePages, pageCount);
  if (!oneSidePages || (s.sides === "single" && oneSidePages.length > 0)) return fail("Choose valid one-side pages.");
  if (typeof s.marginCode !== "boolean") return fail("Choose whether to print the pickup code.");
  const colour = parseColour(s.colour, pageCount);
  if (!colour) return fail("Choose valid colour settings.");

  return {
    ok: true,
    value: {
      pagesPerSide: s.pagesPerSide,
      rotate: s.rotate,
      pageRange: s.pageRange,
      copies: s.copies,
      sides: s.sides,
      oneSidePages,
      colour,
      marginCode: s.marginCode,
    },
  };
}

function parseColour(input: unknown, pageCount: number): OrderSettings["colour"] | null {
  if (typeof input !== "object" || input === null) return null;
  const { mode, pages } = input as Record<string, unknown>;
  if (mode === "bw" || mode === "colour") return { mode };
  const valid = mode === "selected" ? parsePages(pages, pageCount) : null;
  return valid && { mode: "selected", pages: valid };
}

/** Page numbers in order, once each. Null if any of them is wrong. */
function parsePages(input: unknown, pageCount: number): number[] | null {
  if (!Array.isArray(input) || input.length > pageCount) return null;
  const valid = input.every((page): page is number => Number.isInteger(page) && page >= 1 && page <= pageCount);
  return valid ? [...new Set(input)].sort((a, b) => a - b) : null;
}
