// Decides whether each Windows printer can print orders, and if not, why. No Windows here, so it is easy to test.
import type { PrinterProblem, ReportedPrinter } from "@print-shop/shared";
import type { WindowsPrinter } from "./windows-printers.ts";

// Ports and drivers that make a file, or send the pages nowhere, instead of printing on paper.
const FILE_PORTS = ["portprompt:", "file:", "nul", "nul:", "xps:"];
const FILE_DRIVERS = /print to pdf|xps document writer|onenote|send to microsoft|pdf creator|pdf printer|image writer/i;

// Win32_Printer.ExtendedPrinterStatus
const STATUS = { offline: 7, paused: 8, error: 9 } as const;
// Win32_Printer.DetectedErrorState
const ERROR_STATE = { noPaper: 4, noToner: 6, doorOpen: 7, jammed: 8, offline: 9, serviceRequested: 10, outputBinFull: 11 } as const;

/** A reason the printer can never print orders, or null. */
function lastingProblem(printer: WindowsPrinter): PrinterProblem | null {
  const port = printer.port.trim().toLowerCase();
  if (port === "shrfax:" || /\bfax\b/i.test(printer.driver)) return "fax";
  if (FILE_PORTS.includes(port) || FILE_DRIVERS.test(printer.driver)) return "not_paper";
  if (printer.a4 === false) return "no_a4";
  return null;
}

/** A problem someone at the shop can fix, such as no paper, or null. */
function passingProblem(printer: WindowsPrinter): PrinterProblem | null {
  if (printer.offline || printer.status === STATUS.offline || printer.error === ERROR_STATE.offline) return "offline";
  if (printer.status === STATUS.paused) return "paused";
  if (printer.error === ERROR_STATE.noPaper) return "no_paper";
  if (printer.error === ERROR_STATE.jammed) return "paper_jam";
  if (printer.error === ERROR_STATE.doorOpen) return "door_open";
  if (printer.error === ERROR_STATE.noToner) return "no_toner";
  if (printer.status === STATUS.error || printer.error === ERROR_STATE.serviceRequested || printer.error === ERROR_STATE.outputBinFull) {
    return "error";
  }
  return null;
}

/** A printer as the PC reports it, with any passing problem kept apart for the test switch. */
export type CheckedPrinter = ReportedPrinter & { passingProblem: PrinterProblem | null };

/**
 * What the PC reports for one printer. If Windows could not say whether the printer has colour
 * or both sides, the answer is no: the program never offers more than it is sure of.
 */
export function checkPrinter(printer: WindowsPrinter): CheckedPrinter {
  const passing = passingProblem(printer);
  return {
    name: printer.name,
    colour: printer.colour === true,
    doubleSided: printer.doubleSided === true,
    // The lasting reason wins: such a printer can never print orders.
    problem: lastingProblem(printer) ?? passing,
    testOnly: false,
    passingProblem: passing,
  };
}
