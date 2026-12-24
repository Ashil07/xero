// What the shopkeeper chooses each printer for. No database here, so it is easy to test.
import { canEverPrint, type PrinterProblem, type PrinterUse } from "@print-shop/shared";

export type PrinterChoice = PrinterUse & { enabled: boolean };
type Reported = {
  problem: PrinterProblem | null;
  windowsColour: boolean;
  windowsDoubleSided: boolean;
  /** What is saved now. */
  saved: PrinterUse;
};
export type Unticked = "colour" | "doubleSided";
export type Checked = { ok: true; value: PrinterChoice; unticked: Unticked[] } | { ok: false; error: string };

/**
 * Checks a choice sent from the dashboard against what Windows reported.
 * - Switching a printer off always works.
 * - Colour or both sides cannot be added if Windows says the printer lacks them: a printer can quietly ignore
 *   a setting it lacks, and the customer would pay for colour and get black and white.
 * - If one was saved before but Windows no longer reports it, it is unticked and saved, and the shopkeeper is told.
 */
export function checkPrinterChoice(body: unknown, printer: Reported): Checked {
  const choice = body as Partial<Record<keyof PrinterChoice, unknown>> | null;
  const fields = ["enabled", "bw", "colour", "doubleSided"] as const;
  if (!choice || fields.some((field) => typeof choice[field] !== "boolean")) {
    return { ok: false, error: "The choice could not be read. Reload the page and try again." };
  }
  const value = Object.fromEntries(fields.map((field) => [field, choice[field]])) as PrinterChoice;

  const unticked: Unticked[] = [];
  if (value.colour && !printer.windowsColour) {
    if (value.enabled && !printer.saved.colour) return { ok: false, error: "Windows says this printer cannot print in colour." };
    value.colour = false;
    unticked.push("colour");
  }
  if (value.doubleSided && !printer.windowsDoubleSided) {
    if (value.enabled && !printer.saved.doubleSided) return { ok: false, error: "Windows says this printer cannot print on both sides." };
    value.doubleSided = false;
    unticked.push("doubleSided");
  }

  if (value.enabled && !canEverPrint(printer)) return { ok: false, error: "This printer cannot print paper orders, so it cannot be switched on." };
  if (value.enabled && !value.bw && !value.colour) return { ok: false, error: "Choose black and white, colour or both, or switch the printer off." };
  return { ok: true, value, unticked };
}

/** Explains what was unticked, for the shopkeeper. Null if nothing was. */
export function untickedMessage(unticked: readonly Unticked[]): string | null {
  if (unticked.length === 0) return null;
  const names = unticked.map((feature) => (feature === "colour" ? "colour" : "both sides")).join(" and ");
  return `Windows no longer says this printer can print ${names}, so ${unticked.length === 1 ? "it was" : "they were"} unticked.`;
}

/** What Windows still allows of a saved choice, for showing on the page. */
export function allowedUse(saved: PrinterUse, windows: { colour: boolean; doubleSided: boolean }): { use: PrinterUse; unticked: Unticked[] } {
  const unticked: Unticked[] = [];
  if (saved.colour && !windows.colour) unticked.push("colour");
  if (saved.doubleSided && !windows.doubleSided) unticked.push("doubleSided");
  return { use: { bw: saved.bw, colour: saved.colour && windows.colour, doubleSided: saved.doubleSided && windows.doubleSided }, unticked };
}

/** The columns for the printers table. */
export function toPrinterRow(choice: PrinterChoice) {
  return { enabled: choice.enabled, can_bw: choice.bw, can_colour: choice.colour, can_double_sided: choice.doubleSided };
}
