import { describe, expect, test } from "vitest";
import { paiseToRupees, rupees, rupeesToPaise } from "./money";

describe("rupeesToPaise", () => {
  test("whole rupees and up to two decimals become whole paise", () => {
    expect(rupeesToPaise("2")).toBe(200);
    expect(rupeesToPaise("2.5")).toBe(250);
    expect(rupeesToPaise("2.50")).toBe(250);
    expect(rupeesToPaise("0.05")).toBe(5);
    expect(rupeesToPaise(" ₹ 1.10 ")).toBe(110);
    expect(rupeesToPaise("0")).toBe(0);
  });
  test("no rounding mistakes, unlike decimals: 0.29 is 29 paise, not 28.999", () => {
    expect(rupeesToPaise("0.29")).toBe(29);
    expect(rupeesToPaise("1.15")).toBe(115);
  });
  test("parts of a paisa, negatives and words are refused", () => {
    for (const text of ["2.505", "-2", "2.", ".5", "abc", "", "2,50", "1e3", "2 50"]) expect(rupeesToPaise(text)).toBeNull();
  });
  test("more than the database allows is refused", () => {
    expect(rupeesToPaise("10000")).toBe(1_000_000);
    expect(rupeesToPaise("10000.01")).toBeNull();
    expect(rupeesToPaise("99999")).toBeNull();
  });
});

describe("paiseToRupees", () => {
  test("shows two decimals", () => {
    expect(paiseToRupees(250)).toBe("2.50");
    expect(paiseToRupees(5)).toBe("0.05");
    expect(paiseToRupees(0)).toBe("0.00");
    expect(paiseToRupees(1_000_000)).toBe("10000.00");
  });
  test("goes back to the same paise", () => {
    for (const paise of [0, 1, 99, 100, 150, 12345]) expect(rupeesToPaise(paiseToRupees(paise))).toBe(paise);
  });
});

test.each([
  [0, "₹0"],
  [5, "₹0.05"],
  [150, "₹1.50"],
  [2400, "₹24"],
  [12345678, "₹1,23,456.78"],
])("%i paise is %s", (paise, text) => expect(rupees(paise)).toBe(text));
