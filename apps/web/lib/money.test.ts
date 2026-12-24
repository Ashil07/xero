import { expect, test } from "vitest";
import { rupees } from "./money";

test.each([
  [0, "₹0"],
  [5, "₹0.05"],
  [150, "₹1.50"],
  [2400, "₹24"],
  [12345678, "₹1,23,456.78"],
])("%i paise is %s", (paise, text) => expect(rupees(paise)).toBe(text));
