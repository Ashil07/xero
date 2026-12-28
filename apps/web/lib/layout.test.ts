import { expect, test } from "vitest";
import { planSheets, type OrderSettings } from "@print-shop/shared";
import { CODE_MARGIN, EDGE_MARGIN, layoutSides, type PageSize, type Side } from "./layout";

const base: OrderSettings = {
  pagesPerSide: 1,
  rotate: 0,
  pageRange: "",
  copies: 1,
  sides: "single",
  oneSidePages: [],
  colour: { mode: "bw" },
  marginCode: true,
};
const upright: PageSize = { width: 595, height: 842 };
const wide: PageSize = { width: 842, height: 595 };
const pages = (count: number, size = upright) => Array.from({ length: count }, () => size);
const layout = (changes: Partial<OrderSettings>, sizes: PageSize[]) => layoutSides({ ...base, ...changes }, sizes);
const isUpright = (side: Side | undefined) => side!.height > side!.width;

test("1, 2 and 4 pages per side use the paper the way that prints larger", () => {
  expect(isUpright(layout({}, pages(1))[0])).toBe(true);
  expect(isUpright(layout({ pagesPerSide: 2 }, pages(2))[0])).toBe(false);
  expect(isUpright(layout({ pagesPerSide: 4 }, pages(4))[0])).toBe(true);
  expect(isUpright(layout({}, pages(1, wide))[0])).toBe(false);
  expect(isUpright(layout({ pagesPerSide: 2 }, pages(2, wide))[0])).toBe(true);
  expect(isUpright(layout({ pagesPerSide: 4 }, pages(4, wide))[0])).toBe(false);
});

test("pages are read left to right, then top to bottom", () => {
  const [side] = layout({ pagesPerSide: 4 }, pages(4));
  const [a, b, c, d] = side!.pages;
  expect(side!.pages.map((p) => p.page)).toEqual([1, 2, 3, 4]);
  expect(a!.y).toBe(b!.y);
  expect(a!.x).toBeLessThan(b!.x);
  expect(c!.y).toBe(d!.y);
  expect(a!.y).toBeLessThan(c!.y);
});

test("a last page on its own keeps the size and place it would have with a neighbour", () => {
  const sides = layout({ pagesPerSide: 2 }, pages(3));
  expect(sides).toHaveLength(2);
  expect(sides[1]!.pages).toEqual([{ ...sides[0]!.pages[0], page: 3 }]);
});

test("nothing covers the margins, the code or another page, for any mix of sizes", () => {
  const sizes = [upright, wide, { width: 100, height: 3000 }, { width: 4000, height: 80 }, { width: 500, height: 500 }, upright, wide];
  for (const pagesPerSide of [1, 2, 4] as const)
    for (const rotate of [0, 90, 180, 270] as const)
      for (const marginCode of [true, false])
        for (const side of layout({ pagesPerSide, rotate, marginCode }, sizes)) {
          for (const p of side.pages) {
            expect(p.x).toBeGreaterThanOrEqual(EDGE_MARGIN - 0.01);
            expect(p.y).toBeGreaterThanOrEqual(EDGE_MARGIN - 0.01);
            expect(p.x + p.width).toBeLessThanOrEqual(side.width - EDGE_MARGIN + 0.01);
            expect(p.y + p.height).toBeLessThanOrEqual(side.height - (marginCode ? CODE_MARGIN : EDGE_MARGIN) + 0.01);
            for (const q of side.pages) {
              const apart = p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y;
              expect(p === q || apart).toBe(true);
            }
          }
          expect(side.code === null).toBe(!marginCode);
        }
});

test("pages keep their shape, and turning swaps width and height", () => {
  const ratio = (changes: Partial<OrderSettings>) => {
    const page = layout(changes, pages(1))[0]!.pages[0]!;
    return page.width / page.height;
  };
  expect(ratio({})).toBeCloseTo(595 / 842);
  expect(ratio({ rotate: 90 })).toBeCloseTo(842 / 595);
  expect(ratio({ rotate: 180 })).toBeCloseTo(595 / 842);
});

test("the sides agree with the ones the price is worked out from", () => {
  const sizes = pages(11);
  for (const pagesPerSide of [1, 2, 4] as const)
    for (const sides of ["single", "double"] as const)
      for (const pageRange of ["", "2-9", "1,4,7"])
        for (const oneSidePages of sides === "double" ? [[], [1], [4, 5], [11]] : [[]])
          for (const colour of [{ mode: "bw" }, { mode: "colour" }, { mode: "selected", pages: [4, 9] }] as OrderSettings["colour"][]) {
            const settings = { ...base, pagesPerSide, sides, oneSidePages, pageRange, colour };
            const result = layoutSides(settings, sizes);
            const plan = planSheets(settings, sizes.length);
            expect(result.filter((side) => side.colour)).toHaveLength(plan.colourSides.single + plan.colourSides.double);
            expect(result.filter((side) => !side.colour)).toHaveLength(plan.bwSides.single + plan.bwSides.double);
            expect(result.at(-1)!.sheet).toBe(plan.sheetCount);
            expect([...new Set(result.filter((side) => side.colour).map((side) => side.sheet))]).toEqual(plan.colourSheets);
          }
});

test("the back of a sheet follows its front", () => {
  expect(layout({ sides: "double" }, pages(3)).map((side) => [side.sheet, side.back])).toEqual([
    [1, false],
    [1, true],
    [2, false],
  ]);
});

test("a page that prints alone has nothing on its back", () => {
  const sheets = (oneSidePages: number[], count: number) =>
    layout({ sides: "double", oneSidePages }, pages(count)).map((side) => [side.pages[0]!.page, side.sheet, side.back ? "back" : "front"]);
  expect(sheets([1], 4)).toEqual([[1, 1, "front"], [2, 2, "front"], [3, 2, "back"], [4, 3, "front"]]);
  expect(sheets([2], 4)).toEqual([[1, 1, "front"], [2, 2, "front"], [3, 3, "front"], [4, 3, "back"]]);
});
