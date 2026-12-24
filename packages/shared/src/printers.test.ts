import { describe, expect, it } from "vitest";
import {
  canEverPrint,
  describePrinterUse,
  isPrinterProblem,
  PRINTER_PROBLEM_MESSAGES,
  PRINTER_PROBLEMS,
  suggestPrinterUse,
  type PrinterProblem,
} from "./printers.ts";

const printer = (name: string, colour: boolean, doubleSided: boolean, problem: PrinterProblem | null = null) => ({
  name,
  colour,
  doubleSided,
  problem,
});

describe("printer problems", () => {
  it("has a message for every problem", () => {
    for (const problem of PRINTER_PROBLEMS) expect(PRINTER_PROBLEM_MESSAGES[problem].length).toBeGreaterThan(10);
  });

  it("knows its own codes and nothing else", () => {
    expect(isPrinterProblem("no_paper")).toBe(true);
    expect(isPrinterProblem("on_fire")).toBe(false);
    expect(isPrinterProblem(null)).toBe(false);
  });

  it("a file printer, fax or printer without A4 can never print, but a jam can be fixed", () => {
    expect(canEverPrint(printer("PDF", false, false, "not_paper"))).toBe(false);
    expect(canEverPrint(printer("Fax", false, false, "fax"))).toBe(false);
    expect(canEverPrint(printer("Old", false, false, "no_a4"))).toBe(false);
    expect(canEverPrint(printer("HP", false, false, "paper_jam"))).toBe(true);
    expect(canEverPrint(printer("HP", false, false, null))).toBe(true);
  });
});

describe("suggesting what a printer is used for", () => {
  it("suggests the only usable printer for everything Windows says it can do", () => {
    const hp = printer("HP Laser", false, true);
    const suggestion = suggestPrinterUse([printer("Microsoft Print to PDF", true, false, "not_paper"), printer("Fax", false, false, "fax"), hp]);
    expect(suggestion).toEqual({ printer: hp, use: { bw: true, colour: false, doubleSided: true } });
  });

  it("suggests colour and both sides only when the printer has them", () => {
    expect(suggestPrinterUse([printer("Epson", true, true)])?.use).toEqual({ bw: true, colour: true, doubleSided: true });
    expect(suggestPrinterUse([printer("Canon", false, false)])?.use).toEqual({ bw: true, colour: false, doubleSided: false });
  });

  it("still suggests a printer that is only out of paper for now", () => {
    expect(suggestPrinterUse([printer("HP", false, false, "no_paper")])?.printer.name).toBe("HP");
  });

  it("suggests nothing when there are several usable printers, or none", () => {
    expect(suggestPrinterUse([printer("A", false, false), printer("B", true, false)])).toBeNull();
    expect(suggestPrinterUse([printer("PDF", false, false, "not_paper")])).toBeNull();
    expect(suggestPrinterUse([])).toBeNull();
  });

  it("ignores a printer removed from Windows", () => {
    expect(suggestPrinterUse([printer("Gone", true, true, "missing"), printer("HP", false, false)])?.printer.name).toBe("HP");
  });

  it("describes the use in plain words", () => {
    expect(describePrinterUse({ bw: true, colour: true, doubleSided: true })).toBe("black and white, colour and both sides");
    expect(describePrinterUse({ bw: true, colour: false, doubleSided: true })).toBe("black and white and both sides");
    expect(describePrinterUse({ bw: true, colour: false, doubleSided: false })).toBe("black and white");
    expect(describePrinterUse({ bw: false, colour: false, doubleSided: false })).toBe("nothing");
  });
});
