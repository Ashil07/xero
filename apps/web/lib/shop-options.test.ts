import { expect, test } from "vitest";
import { shopOptions, type PrinterAbility } from "./shop-options";

const rates = (["bw", "colour"] as const).flatMap((kind) => (["single", "double"] as const).map((sides) => ({ kind, sides })));
const printer = (changes: Partial<PrinterAbility>): PrinterAbility => ({ bw: true, colour: false, doubleSided: false, online: true, ...changes });
const none = { single: false, double: false };

test("colour needs a colour printer that is online now", () => {
  expect(shopOptions([printer({ colour: true })], rates).colour.single).toBe(true);
  expect(shopOptions([printer({ colour: true, online: false }), printer({})], rates).colour).toEqual(none);
  expect(shopOptions([printer({})], rates).colour).toEqual(none);
});

test("black and white can wait for a printer that is offline", () => {
  expect(shopOptions([printer({ online: false })], rates).bw).toEqual({ single: true, double: false });
});

test("one printer must do both colour and both sides", () => {
  const options = shopOptions([printer({ colour: true }), printer({ doubleSided: true })], rates);
  expect(options).toEqual({ bw: { single: true, double: true }, colour: { single: true, double: false } });
});

test("nothing is offered without a price or a printer", () => {
  expect(shopOptions([printer({ colour: true, doubleSided: true })], [{ kind: "bw", sides: "single" }])).toEqual({
    bw: { single: true, double: false },
    colour: none,
  });
  expect(shopOptions([], rates)).toEqual({ bw: none, colour: none });
});
