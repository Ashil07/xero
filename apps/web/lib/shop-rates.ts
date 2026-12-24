import type { RateKind, Result, Sides } from "@print-shop/shared";
import { paiseToRupees, rupeesToPaise } from "./money";

export const RATE_KINDS: { kind: RateKind; label: string; required: boolean }[] = [
  { kind: "bw", label: "Black and white", required: true },
  { kind: "colour", label: "Colour", required: true },
  { kind: "bw_in_mixed", label: "Black and white pages in mixed files", required: false },
];
export const SIDES: { sides: Sides; label: string }[] = [
  { sides: "single", label: "One side" },
  { sides: "double", label: "Both sides" },
];

/** What the owner typed, in rupees, for each kind and sides. Empty means no rate. */
export type RateForm = Record<RateKind, Record<Sides, string>>;
export type RateRow = { kind: RateKind; sides: Sides; price_paise: number };
export type RateChanges = { save: RateRow[]; remove: { kind: RateKind; sides: Sides }[] };

const fail = (error: string) => ({ ok: false, error }) as const;

/** Checks the rates form sent by the browser and works out what to save in paise. */
export function parseRates(input: unknown): Result<RateChanges> {
  if (typeof input !== "object" || input === null) return fail("Rates are missing.");
  const form = input as Record<string, unknown>;
  const changes: RateChanges = { save: [], remove: [] };

  for (const { kind, label, required } of RATE_KINDS) {
    const row = form[kind];
    if (typeof row !== "object" || row === null) return fail("Rates are missing.");
    for (const { sides, label: sidesLabel } of SIDES) {
      const text = (row as Record<string, unknown>)[sides];
      if (typeof text !== "string") return fail("Rates are missing.");
      const name = `${label}, ${sidesLabel.toLowerCase()}`;
      if (text.trim() === "") {
        if (required) return fail(`Enter a rate for: ${name}.`);
        changes.remove.push({ kind, sides });
        continue;
      }
      const paise = rupeesToPaise(text);
      if (paise === null) return fail(`Write the rate for "${name}" in rupees, like 2 or 2.50, up to ₹10,000.`);
      changes.save.push({ kind, sides, price_paise: paise });
    }
  }
  return { ok: true, value: changes };
}

/** Fills the form from the saved rates. A rate that is not saved shows as empty. */
export function toRateForm(rows: { kind: string; sides: string; price_paise: number }[]): RateForm {
  const form = Object.fromEntries(RATE_KINDS.map(({ kind }) => [kind, { single: "", double: "" }])) as RateForm;
  for (const row of rows) {
    const kind = form[row.kind as RateKind];
    if (kind && (row.sides === "single" || row.sides === "double")) kind[row.sides] = paiseToRupees(row.price_paise);
  }
  return form;
}
