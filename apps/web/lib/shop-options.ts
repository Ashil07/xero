import type { Rate, Sides } from "@print-shop/shared";

/** What a customer can choose right now, for one-sided and both-sided printing. */
export type ShopOptions = Record<"bw" | "colour", Record<Sides, boolean>>;
export type PrinterAbility = { bw: boolean; colour: boolean; doubleSided: boolean; online: boolean };

/**
 * Something can be chosen if a printer can do it and the shop has set its price. Colour also needs
 * the printer to be online now. Black and white does not: it can wait for the shop's PC.
 */
export function shopOptions(printers: PrinterAbility[], rates: Pick<Rate, "kind" | "sides">[]): ShopOptions {
  const can = (kind: "bw" | "colour", sides: Sides) =>
    rates.some((rate) => rate.kind === kind && rate.sides === sides) &&
    printers.some(
      (printer) => printer[kind] && (sides === "single" || printer.doubleSided) && (kind === "bw" || printer.online),
    );
  return {
    bw: { single: can("bw", "single"), double: can("bw", "double") },
    colour: { single: can("colour", "single"), double: can("colour", "double") },
  };
}
