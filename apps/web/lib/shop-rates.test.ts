import { describe, expect, test } from "vitest";
import { parseRates, toRateForm, type RateForm } from "./shop-rates";

const form: RateForm = {
  bw: { single: "2", double: "1.50" },
  colour: { single: "10", double: "9" },
  bw_in_mixed: { single: "", double: "" },
};
const error = (input: unknown) => {
  const result = parseRates(input);
  return result.ok ? null : result.error;
};

describe("parseRates", () => {
  test("rupees become whole paise, and an empty mixed-file rate is removed", () => {
    expect(parseRates(form)).toEqual({
      ok: true,
      value: {
        save: [
          { kind: "bw", sides: "single", price_paise: 200 },
          { kind: "bw", sides: "double", price_paise: 150 },
          { kind: "colour", sides: "single", price_paise: 1000 },
          { kind: "colour", sides: "double", price_paise: 900 },
        ],
        remove: [
          { kind: "bw_in_mixed", sides: "single" },
          { kind: "bw_in_mixed", sides: "double" },
        ],
      },
    });
  });
  test("a mixed-file rate is saved when filled in", () => {
    const result = parseRates({ ...form, bw_in_mixed: { single: "3", double: "" } });
    expect(result.ok && result.value.save).toContainEqual({ kind: "bw_in_mixed", sides: "single", price_paise: 300 });
    expect(result.ok && result.value.remove).toEqual([{ kind: "bw_in_mixed", sides: "double" }]);
  });
  test("the four main rates are required", () => {
    expect(error({ ...form, bw: { single: "", double: "1" } })).toBe("Enter a rate for: Black and white, one side.");
    expect(error({ ...form, colour: { single: "1", double: " " } })).toBe("Enter a rate for: Colour, both sides.");
  });
  test("a wrong amount is refused, never rounded", () => {
    expect(error({ ...form, bw: { single: "2.505", double: "1" } })).toMatch(/in rupees/);
    expect(error({ ...form, bw: { single: "-1", double: "1" } })).toMatch(/in rupees/);
  });
  test("numbers instead of text, or missing rows, are refused", () => {
    expect(error({ ...form, bw: { single: 2, double: "1" } })).toBe("Rates are missing.");
    expect(error({ bw: form.bw, colour: form.colour })).toBe("Rates are missing.");
    expect(error(null)).toBe("Rates are missing.");
  });
});

describe("toRateForm", () => {
  test("shows saved rates in rupees, and missing ones as empty", () => {
    expect(
      toRateForm([
        { kind: "bw", sides: "single", price_paise: 200 },
        { kind: "bw_in_mixed", sides: "double", price_paise: 125 },
        { kind: "unknown", sides: "single", price_paise: 1 },
      ]),
    ).toEqual({
      bw: { single: "2.00", double: "" },
      colour: { single: "", double: "" },
      bw_in_mixed: { single: "", double: "1.25" },
    });
  });
});
