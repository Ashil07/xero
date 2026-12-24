// The test switch: lets a developer count a pretend printer, such as "Test Shop Printer", as usable.
// Off unless PRINT_AGENT_TEST_PRINTERS is set. It never works in the installed program, or with a real website.
//
// Example: PRINT_AGENT_TEST_PRINTERS="Test Shop Printer=colour,both-sides"
// Each entry is a Windows printer name, then "=" and what it pretends to do: bw, colour, both-sides.
// Black and white is always on. Separate several printers with ";".
import { LASTING_PRINTER_PROBLEMS, type ReportedPrinter } from "@print-shop/shared";
import { isLocalSite } from "./config.ts";

export type TestPrinters = Map<string, { colour: boolean; doubleSided: boolean }>;
export type TestSwitch =
  | { state: "off" }
  | { state: "on"; printers: TestPrinters }
  | { state: "refused"; reason: string }
  | { state: "invalid"; error: string };

const FEATURES = new Set(["bw", "colour", "both-sides"]);

/** Reads the switch, and refuses it outside a developer's own computer. */
export function readTestSwitch(text: string | undefined, where: { isPackaged: boolean; siteUrl: string }): TestSwitch {
  if (text === undefined || text.trim() === "") return { state: "off" };
  if (where.isPackaged) return { state: "refused", reason: "Test printers are never allowed in the installed program." };
  if (!isLocalSite(where.siteUrl)) return { state: "refused", reason: "Test printers are allowed only with the website on this computer." };

  const printers: TestPrinters = new Map();
  for (const entry of text.split(";")) {
    if (entry.trim() === "") continue;
    const at = entry.lastIndexOf("=");
    const name = (at === -1 ? entry : entry.slice(0, at)).trim();
    const features = at === -1 ? [] : entry.slice(at + 1).split(",").map((feature) => feature.trim().toLowerCase()).filter(Boolean);
    if (name === "") return { state: "invalid", error: `"${entry.trim()}" has no printer name.` };
    const unknown = features.find((feature) => !FEATURES.has(feature));
    if (unknown) return { state: "invalid", error: `"${unknown}" is not a feature. Use bw, colour or both-sides.` };
    printers.set(name, { colour: features.includes("colour"), doubleSided: features.includes("both-sides") });
  }
  if (printers.size === 0) return { state: "off" };
  return { state: "on", printers };
}

/**
 * Marks the chosen printers as test only, with the pretend features. Printers not named stay as Windows reported them.
 * Only the lasting reason ("does not print on paper") is set aside. A passing problem Windows reports, such as
 * the printer being paused, is kept, so nothing is sent to a paused test printer.
 * Returns the names that Windows does not have, so a typing mistake is shown, not ignored.
 */
export function applyTestSwitch(printers: ReportedPrinter[], testSwitch: TestSwitch): { printers: ReportedPrinter[]; notFound: string[] } {
  if (testSwitch.state !== "on") return { printers, notFound: [] };
  const names = new Set(printers.map((printer) => printer.name));
  return {
    printers: printers.map((printer) => {
      const pretend = testSwitch.printers.get(printer.name);
      if (!pretend) return printer;
      const passing = (printer as ReportedPrinter & { passingProblem?: ReportedPrinter["problem"] }).passingProblem ?? null;
      const problem = printer.problem && LASTING_PRINTER_PROBLEMS.includes(printer.problem) ? passing : printer.problem;
      return { ...printer, ...pretend, problem, testOnly: true };
    }),
    notFound: [...testSwitch.printers.keys()].filter((name) => !names.has(name)),
  };
}
