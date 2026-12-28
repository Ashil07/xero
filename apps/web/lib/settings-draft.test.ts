import { expect, test } from "vitest";
import { FIRST_DRAFT, readDraft, type SettingsDraft } from "./settings-draft";
import type { ShopOptions } from "./shop-options";

const both = { single: true, double: true };
const none = { single: false, double: false };
const everything: ShopOptions = { bw: both, colour: both };
const read = (changes: Partial<SettingsDraft>, options = everything) => readDraft({ ...FIRST_DRAFT, ...changes }, 10, options);

test("the first draft is ready to use", () => {
  expect(read({})).toEqual({
    ok: true,
    value: { pagesPerSide: 1, rotate: 0, pageRange: "", copies: 1, sides: "single", oneSidePages: [], colour: { mode: "bw" }, marginCode: false },
  });
});

test("colour pages are read like a page range, but empty is not every page", () => {
  expect(read({ colourMode: "selected", colourPages: "7, 1-2" })).toMatchObject({ ok: true, value: { colour: { mode: "selected", pages: [1, 2, 7] } } });
  expect(read({ colourMode: "selected", colourPages: " " })).toMatchObject({ ok: false, field: "colour" });
  expect(read({ colourMode: "selected", colourPages: "11" })).toMatchObject({ ok: false, field: "colour" });
  expect(read({ colourMode: "colour", colourPages: "nonsense" }).ok).toBe(true);
});

test.each(["", "0", "1.5", "-1", "101", "two", "99999"])("%j copies is refused", (copies) => {
  expect(read({ copies })).toMatchObject({ ok: false, field: "copies" });
});

test("a wrong page range is shown at the page range", () => {
  expect(read({ pageRange: "11" })).toMatchObject({ ok: false, field: "pageRange" });
});

test("a choice that the shop cannot print is refused with the thing to change", () => {
  const noColour: ShopOptions = { bw: both, colour: none };
  expect(read({ colourMode: "colour" }, noColour)).toMatchObject({ ok: false, field: "colour" });
  expect(read({ colourMode: "selected", colourPages: "1" }, noColour)).toMatchObject({ ok: false, field: "colour" });
  expect(read({ colourMode: "bw", sides: "double" }, noColour).ok).toBe(true);

  const colourOneSide: ShopOptions = { bw: both, colour: { single: true, double: false } };
  expect(read({ colourMode: "colour", sides: "double" }, colourOneSide)).toMatchObject({ ok: false, field: "sides" });
  expect(read({ colourMode: "selected", colourPages: "1" }, { bw: none, colour: both })).toMatchObject({ ok: false, field: "colour" });
});

test("some pages on one side is a both-sides order with those pages alone", () => {
  expect(read({ sides: "some", oneSidePages: "1, 3-4" })).toMatchObject({ ok: true, value: { sides: "double", oneSidePages: [1, 3, 4] } });
  expect(read({ sides: "some", oneSidePages: " " })).toMatchObject({ ok: false, field: "sides" });
  expect(read({ sides: "some", oneSidePages: "11" })).toMatchObject({ ok: false, field: "sides" });
  // What was typed before does not count once another choice is made.
  expect(read({ sides: "double", oneSidePages: "1" })).toMatchObject({ ok: true, value: { oneSidePages: [] } });
  expect(read({ sides: "some", oneSidePages: "1" }, { bw: { single: true, double: false }, colour: none })).toMatchObject({ ok: false, field: "sides" });
});
