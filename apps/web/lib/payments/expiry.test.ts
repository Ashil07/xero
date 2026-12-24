import { expect, test } from "vitest";
import { isOver } from "./expiry";

const at = (minutes: number) => new Date(Date.parse("2026-12-24T10:00:00Z") + minutes * 60_000);
const end = at(0).toISOString();

test("an unpaid order ends on time, unless a payment may still be on its way", () => {
  expect(isOver(end, false, at(-1))).toBe(false);
  expect(isOver(end, false, at(0))).toBe(true);
  expect(isOver(end, true, at(14))).toBe(false);
  expect(isOver(end, true, at(15))).toBe(true);
});
