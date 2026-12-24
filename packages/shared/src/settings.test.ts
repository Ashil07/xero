import { expect, test } from "vitest";
import { parseOrderSettings, parsePageRange, type OrderSettings } from "./index.ts";

const good: OrderSettings = {
  pagesPerSide: 1,
  rotate: 0,
  pageRange: "",
  copies: 1,
  sides: "single",
  oneSidePages: [],
  colour: { mode: "bw" },
  marginCode: true,
};

test("page ranges are sorted and never counted twice", () => {
  expect(parsePageRange("", 3)).toEqual({ ok: true, value: [1, 2, 3] });
  expect(parsePageRange("7, 1-3,2", 10)).toEqual({ ok: true, value: [1, 2, 3, 7] });
});

test.each(["0", "5-2", "11", "1-11", "a", "1,,2", "1-", "-3", "1.5", "99999999999"])("page range %j is refused", (text) => {
  expect(parsePageRange(text, 10).ok).toBe(false);
});

test("good settings pass, and unknown fields such as a price are dropped", () => {
  expect(parseOrderSettings({ ...good, totalPaise: 1 }, 5)).toEqual({ ok: true, value: good });
});

test.each([
  ["nothing", null],
  ["3 pages per side", { ...good, pagesPerSide: 3 }],
  ["odd rotation", { ...good, rotate: 45 }],
  ["no copies", { ...good, copies: 0 }],
  ["half a copy", { ...good, copies: 1.5 }],
  ["negative copies", { ...good, copies: -1 }],
  ["too many copies", { ...good, copies: 101 }],
  ["copies as text", { ...good, copies: "2" }],
  ["unknown sides", { ...good, sides: "triple" }],
  ["page outside the file", { ...good, pageRange: "6" }],
  ["colour page outside the file", { ...good, colour: { mode: "selected", pages: [6] } }],
  ["one-side pages in a one-side order", { ...good, oneSidePages: [1] }],
  ["one-side page outside the file", { ...good, sides: "double", oneSidePages: [6] }],
  ["missing one-side pages", { ...good, sides: "double", oneSidePages: undefined }],
  ["unknown colour mode", { ...good, colour: { mode: "free" } }],
  ["missing margin code", { ...good, marginCode: undefined }],
])("%s is refused", (_name, input) => {
  expect(parseOrderSettings(input, 5).ok).toBe(false);
});
