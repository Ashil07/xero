// Why a printer cannot be used, in the same words on the shop's PC and on the dashboard.
// The database accepts only these codes (see the printers migration).

export const PRINTER_PROBLEMS = [
  // Lasting: the printer can never print paper orders, so it cannot be switched on.
  "not_paper",
  "fax",
  "no_a4",
  // For now: it may work again once someone fixes it.
  "missing",
  "offline",
  "paused",
  "no_paper",
  "paper_jam",
  "door_open",
  "no_toner",
  "error",
] as const;
export type PrinterProblem = (typeof PRINTER_PROBLEMS)[number];

/** Problems that mean the printer can never be used for orders. */
export const LASTING_PRINTER_PROBLEMS: readonly PrinterProblem[] = ["not_paper", "fax", "no_a4"];

export const PRINTER_PROBLEM_MESSAGES: Record<PrinterProblem, string> = {
  not_paper: "Cannot be used: it does not print on paper. It saves a file, or sends the pages nowhere.",
  fax: "Cannot be used: this is a fax, not a printer.",
  no_a4: "Cannot be used: its driver has no A4 paper. Install the maker's driver for this printer.",
  missing: "Not found on the PC any more. Check that it is still installed in Windows.",
  offline: "Windows says it is offline. Check that it is switched on and its cable or Wi-Fi is connected.",
  paused: "Paused in Windows. Open Printers & scanners on the PC and resume it.",
  no_paper: "Out of paper. Add A4 paper.",
  paper_jam: "Paper jam. Clear the paper, then close the printer.",
  door_open: "A door or cover is open. Close it.",
  no_toner: "Out of toner or ink.",
  error: "Windows reports a problem with this printer. Check the printer's screen.",
};

export function isPrinterProblem(value: unknown): value is PrinterProblem {
  return typeof value === "string" && (PRINTER_PROBLEMS as readonly string[]).includes(value);
}

/** What Windows says one printer can do. */
export type ReportedPrinter = {
  name: string;
  colour: boolean;
  doubleSided: boolean;
  /** The most important problem, or null if it is ready. */
  problem: PrinterProblem | null;
  /** Only on a developer's PC: a pretend printer that counts as usable. Never in a real shop. */
  testOnly: boolean;
};

export type PrinterUse = { bw: boolean; colour: boolean; doubleSided: boolean };

/** True if the printer could print orders, now or once a passing problem is fixed. */
export function canEverPrint(printer: { problem: PrinterProblem | null }): boolean {
  return printer.problem === null || !LASTING_PRINTER_PROBLEMS.includes(printer.problem);
}

/**
 * If only one printer can be used, suggest it for everything it supports: black and white always,
 * and colour and both sides only if Windows says it can. With several printers, the shopkeeper decides.
 */
export function suggestPrinterUse<P extends { problem: PrinterProblem | null; colour: boolean; doubleSided: boolean }>(
  printers: readonly P[],
): { printer: P; use: PrinterUse } | null {
  // A printer that was removed from Windows does not count.
  const usable = printers.filter((printer) => canEverPrint(printer) && printer.problem !== "missing");
  if (usable.length !== 1) return null;
  const printer = usable[0]!;
  return { printer, use: { bw: true, colour: printer.colour, doubleSided: printer.doubleSided } };
}

/** "black and white, colour and both sides" */
export function describePrinterUse(use: PrinterUse): string {
  const parts = [use.bw && "black and white", use.colour && "colour", use.doubleSided && "both sides"].filter(Boolean) as string[];
  if (parts.length === 0) return "nothing";
  if (parts.length === 1) return parts[0]!;
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
