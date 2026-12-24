import { expect, test } from "vitest";
import { planSheets, priceLines, totalPaise, type OrderSettings, type Rate } from "./index.ts";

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
const none = { single: 0, double: 0 };
const rates: Rate[] = [
  { kind: "bw", sides: "single", pricePaise: 200 },
  { kind: "bw", sides: "double", pricePaise: 150 },
  { kind: "colour", sides: "single", pricePaise: 1000 },
  { kind: "colour", sides: "double", pricePaise: 900 },
];

function price(changes: Partial<OrderSettings>, pages: number, mode: "colour_printer" | "split" = "colour_printer", r = rates) {
  const settings = { ...base, ...changes };
  return totalPaise(planSheets(settings, pages), mode, r);
}

test("each printed side is charged", () => {
  expect(price({}, 5)).toBe(1000);
  expect(price({ copies: 3 }, 5)).toBe(3000);
  expect(price({ pageRange: "2-3" }, 5)).toBe(400);
  expect(price({ colour: { mode: "colour" } }, 5)).toBe(5000);
});

test("both-sides printing uses its own rate, and a blank back is free", () => {
  expect(planSheets({ ...base, sides: "double" }, 5)).toEqual({ sheetCount: 3, colourSheets: [], bwSides: { single: 0, double: 5 }, colourSides: none });
  expect(price({ sides: "double" }, 5)).toBe(750);
});

test("several pages on a side are one side", () => {
  expect(price({ pagesPerSide: 2 }, 5)).toBe(600);
  expect(price({ pagesPerSide: 4 }, 5)).toBe(400);
});

test("one colour page makes its whole side colour, but not the other side", () => {
  const plan = planSheets({ ...base, pagesPerSide: 2, sides: "double", colour: { mode: "selected", pages: [3] } }, 8);
  expect(plan).toEqual({ sheetCount: 2, colourSheets: [1], bwSides: { single: 0, double: 3 }, colourSides: { single: 0, double: 1 } });
});

test("a colour page outside the page range costs nothing", () => {
  expect(price({ pageRange: "1-2", colour: { mode: "selected", pages: [5] } }, 5)).toBe(400);
});

test("every copy starts on a new sheet", () => {
  const plan = planSheets({ ...base, copies: 2, sides: "double", colour: { mode: "selected", pages: [3] } }, 3);
  expect(plan).toEqual({ sheetCount: 4, colourSheets: [2, 4], bwSides: { single: 0, double: 4 }, colourSides: { single: 0, double: 2 } });
});

test("the special black and white rate is only for mixed files on the colour printer", () => {
  const withMixed: Rate[] = [...rates, { kind: "bw_in_mixed", sides: "single", pricePaise: 300 }];
  const mixed: Partial<OrderSettings> = { colour: { mode: "selected", pages: [1] } };
  expect(price(mixed, 3, "colour_printer", withMixed)).toBe(1000 + 600);
  expect(price(mixed, 3, "colour_printer")).toBe(1000 + 400);
  expect(price(mixed, 3, "split", withMixed)).toBe(1000 + 400);
  expect(price({}, 3, "colour_printer", withMixed)).toBe(600);
});

test("a missing or broken rate stops the order instead of making it free", () => {
  expect(() => price({}, 1, "split", [])).toThrow("no black and white rate");
  expect(() => price({}, 1, "split", [{ kind: "bw", sides: "single", pricePaise: 1.5 }])).toThrow("whole paise");
});

test("a page that prints alone gets its own sheet and the one-side rate", () => {
  // Sheets: 1 | 2 and 3 | 4 and 5.
  const cover: Partial<OrderSettings> = { sides: "double", oneSidePages: [1] };
  expect(planSheets({ ...base, ...cover }, 5)).toEqual({
    sheetCount: 3,
    colourSheets: [],
    bwSides: { single: 1, double: 4 },
    colourSides: none,
  });
  expect(price(cover, 5)).toBe(200 + 4 * 150);
  expect(price({ ...cover, copies: 3 }, 5)).toBe(3 * 800);
  expect(price({ ...cover, colour: { mode: "selected", pages: [1] } }, 5)).toBe(1000 + 4 * 150);
});

test("a page before one that prints alone keeps a blank back", () => {
  // Sheets: 1 | 2 | 3 and 4.
  const plan = planSheets({ ...base, sides: "double", oneSidePages: [2], colour: { mode: "selected", pages: [3] } }, 4);
  expect(plan).toMatchObject({ sheetCount: 3, colourSheets: [3], bwSides: { single: 1, double: 2 }, colourSides: { single: 0, double: 1 } });
});

test("marking every page as one-side costs the same as a one-side order", () => {
  expect(price({ sides: "double", oneSidePages: [1, 2, 3, 4, 5] }, 5)).toBe(price({}, 5));
});

test("with several pages on a side, one of them is enough to print that side alone", () => {
  // Sides: 1-2, 3-4, 5-6. The middle one is alone.
  expect(planSheets({ ...base, pagesPerSide: 2, sides: "double", oneSidePages: [4] }, 6)).toMatchObject({
    sheetCount: 3,
    bwSides: { single: 1, double: 2 },
  });
});

test("the price lines say how many sides cost what", () => {
  const plan = planSheets({ ...base, sides: "double", oneSidePages: [1], colour: { mode: "selected", pages: [1, 2] } }, 5);
  expect(priceLines(plan, "colour_printer", rates)).toEqual([
    { kind: "bw", rate: "double", sides: 3, ratePaise: 150, totalPaise: 450 },
    { kind: "colour", rate: "single", sides: 1, ratePaise: 1000, totalPaise: 1000 },
    { kind: "colour", rate: "double", sides: 1, ratePaise: 900, totalPaise: 900 },
  ]);
});
