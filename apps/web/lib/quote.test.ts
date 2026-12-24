import { expect, test } from "vitest";
import type { MixedFileMode, OrderSettings, Rate } from "@print-shop/shared";
import { quoteOrder } from "./quote";

const both = { single: true, double: true };
const none = { single: false, double: false };
const rates: Rate[] = [
  { kind: "bw", sides: "single", pricePaise: 200 },
  { kind: "bw", sides: "double", pricePaise: 150 },
  { kind: "colour", sides: "single", pricePaise: 1000 },
  { kind: "colour", sides: "double", pricePaise: 900 },
  { kind: "bw_in_mixed", sides: "single", pricePaise: 333 },
];
const base: OrderSettings = { pagesPerSide: 1, rotate: 0, pageRange: "", copies: 1, sides: "single", oneSidePages: [], colour: { mode: "bw" }, marginCode: true };
const mixed = { colour: { mode: "selected", pages: [1] } } as const;

function quote(changes: object, { pages = 12, mode = "colour_printer" as MixedFileMode, options = { bw: both, colour: both } } = {}) {
  const result = quoteOrder({ ...base, ...changes }, pages, { options, rates, mixedFileMode: mode });
  return result.ok ? result.value.quote : result.error;
}

test("the total and its lines agree, in whole paise", () => {
  expect(quote({})).toEqual({
    totalPaise: 2400,
    lines: [{ kind: "bw", rate: "single", sides: 12, ratePaise: 200, totalPaise: 2400 }],
    sheetCount: 12,
    pageCount: 12,
  });
  expect(quote({ ...mixed, copies: 2 })).toMatchObject({
    totalPaise: 22 * 333 + 2 * 1000,
    lines: [
      { kind: "bw", rate: "single", sides: 22, ratePaise: 333, totalPaise: 7326 },
      { kind: "colour", rate: "single", sides: 2, ratePaise: 1000, totalPaise: 2000 },
    ],
  });
  expect(quote({ colour: { mode: "colour" }, sides: "double" })).toMatchObject({ totalPaise: 12 * 900, sheetCount: 6 });
});

test("a price sent by the browser changes nothing", () => {
  const cheat = { totalPaise: 1, total_paise: 1, price: 0, pricePaise: 0, pageCount: 1, sheetCount: 1, rates: [] };
  expect(quote(cheat)).toEqual(quote({}));
});

test.each([{ copies: 0 }, { copies: -5 }, { copies: 0.5 }, { copies: "1" }, { copies: 101 }, { pageRange: "13" }, { sides: "none" }, { pagesPerSide: 100 }])(
  "%j is refused",
  (changes) => expect(quote(changes)).toBeTypeOf("string"),
);

test("the page limit holds for the whole order", () => {
  expect(quote({}, { pages: 200 })).toMatchObject({ pageCount: 200 });
  expect(quote({}, { pages: 201 })).toContain("limit is 200");
});

test("colour is refused while no colour printer is online", () => {
  const options = { bw: both, colour: none };
  expect(quote(mixed, { options })).toContain("Colour is not available");
  expect(quote({}, { options })).toMatchObject({ totalPaise: 2400 });
});

test("the pickup code stays on when an order prints in two piles", () => {
  const noCode = { ...mixed, marginCode: false };
  expect(quote(noCode, { mode: "split" })).toContain("two piles");
  expect(quote(noCode)).toMatchObject({ sheetCount: 12 });
  expect(quote({ marginCode: false }, { mode: "split" })).toMatchObject({ sheetCount: 12 });
  expect(quote({ colour: { mode: "colour" }, marginCode: false }, { mode: "split" })).toMatchObject({ sheetCount: 12 });
});

test("pages on one side need a one-side price", () => {
  const cover = { sides: "double", oneSidePages: [1] };
  expect(quote(cover)).toMatchObject({ totalPaise: 200 + 11 * 150, sheetCount: 7 });
  expect(quote(cover, { options: { bw: { single: false, double: true }, colour: none } })).toContain("cannot mix");
});
