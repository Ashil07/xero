// What the shopkeeper chooses each printer for. No database here, so it is easy to test.
import { canEverPrint, type PrinterProblem, type PrinterUse } from "@print-shop/shared";

export type PrinterChoice = PrinterUse & { enabled: boolean };
type Reported = { problem: PrinterProblem | null; windowsColour: boolean; windowsDoubleSided: boolean };

/**
 * Checks a choice sent from the dashboard against what Windows reported.
 * Colour or both sides are refused if Windows says the printer cannot do them: a printer can quietly
 * ignore a setting it lacks, and the customer would pay for colour and get black and white.
 */
export function checkPrinterChoice(body: unknown, printer: Reported): { ok: true; value: PrinterChoice } | { ok: false; error: string } {
  const choice = body as Partial<Record<keyof PrinterChoice, unknown>> | null;
  const fields = ["enabled", "bw", "colour", "doubleSided"] as const;
  if (!choice || fields.some((field) => typeof choice[field] !== "boolean")) {
    return { ok: false, error: "The choice could not be read. Reload the page and try again." };
  }
  const value = Object.fromEntries(fields.map((field) => [field, choice[field]])) as PrinterChoice;

  if (value.enabled && !canEverPrint(printer)) return { ok: false, error: "This printer cannot print paper orders, so it cannot be switched on." };
  if (value.enabled && !value.bw && !value.colour) return { ok: false, error: "Choose black and white, colour or both, or switch the printer off." };
  if (value.colour && !printer.windowsColour) return { ok: false, error: "Windows says this printer cannot print in colour." };
  if (value.doubleSided && !printer.windowsDoubleSided) return { ok: false, error: "Windows says this printer cannot print on both sides." };
  return { ok: true, value };
}

/** The columns for the printers table. */
export function toPrinterRow(choice: PrinterChoice) {
  return { enabled: choice.enabled, can_bw: choice.bw, can_colour: choice.colour, can_double_sided: choice.doubleSided };
}
