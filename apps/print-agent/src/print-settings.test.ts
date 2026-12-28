import { describe, expect, it } from "vitest";
import { jobFileName, mayPrintOn, pageRange, printPlan, type Job } from "./print-settings.ts";

const job = (change: Partial<Job> = {}): Job => ({
  id: "1b2c3d4e-0000-4000-8000-000000000000",
  orderId: "o",
  orderNumber: 1042,
  sheets: [1, 2, 3],
  sheetCount: 3,
  copies: 1,
  colour: false,
  colourSheets: [],
  doubleSided: false,
  ...change,
});

describe("which printers the program may print on", () => {
  it("a developer's copy prints only on Test Shop Printer, through the test switch", () => {
    expect(mayPrintOn({ name: "Test Shop Printer", testOnly: true }, false)).toEqual({ ok: true });
    expect(mayPrintOn({ name: "Test Shop Printer", testOnly: false }, false).ok).toBe(false);
    expect(mayPrintOn({ name: "Microsoft Print to PDF", testOnly: true }, false).ok).toBe(false);
    expect(mayPrintOn({ name: "HP LaserJet", testOnly: false }, false).ok).toBe(false);
  });

  it("a developer's copy prints on a real printer only if the real-printer switch names it", () => {
    const hp = { name: "HP Laser MFP 131 133 135-138", testOnly: false };
    expect(mayPrintOn(hp, false)).toEqual({ ok: false, reason: expect.stringContaining("PRINT_AGENT_REAL_PRINTERS") });
    expect(mayPrintOn(hp, false, new Set(["Canon LBP2900"])).ok).toBe(false);
    expect(mayPrintOn(hp, false, new Set([hp.name]))).toEqual({ ok: true });
    // Naming a printer as real never lets a test printer other than Test Shop Printer through.
    expect(mayPrintOn({ name: "Microsoft Print to PDF", testOnly: true }, false, new Set(["Microsoft Print to PDF"])).ok).toBe(false);
  });

  it("the installed program ignores the real-printer switch", () => {
    expect(mayPrintOn({ name: "HP LaserJet", testOnly: false }, true, new Set())).toEqual({ ok: true });
    expect(mayPrintOn({ name: "Test Shop Printer", testOnly: true }, true, new Set(["Test Shop Printer"])).ok).toBe(false);
  });

  it("the installed program prints on real printers, never on a test printer", () => {
    expect(mayPrintOn({ name: "HP LaserJet", testOnly: false }, true)).toEqual({ ok: true });
    expect(mayPrintOn({ name: "Test Shop Printer", testOnly: true }, true).ok).toBe(false);
  });
});

describe("what is sent to Windows", () => {
  const parts = (j: Job) => {
    const plan = printPlan(j, "P");
    if (!plan.ok) throw new Error(plan.reason);
    return plan.parts.map((part) => part.pages ?? "whole file");
  };

  it("always names the printer, uses A4 at true size and sends one copy at a time", () => {
    expect(printPlan(job(), "Test Shop Printer")).toEqual({
      ok: true,
      parts: [{ printer: "Test Shop Printer", monochrome: true, side: "simplex", paperSize: "A4", scale: "noscale", copies: 1 }],
    });
  });

  it("colour and both sides follow the job", () => {
    const plan = printPlan(job({ colour: true, doubleSided: true, colourSheets: [1, 2, 3] }), "P");
    expect(plan.ok && plan.parts[0]).toMatchObject({ monochrome: false, side: "duplexlong" });
  });

  it("sends the one-copy file once for each copy, in order", () => {
    // 3 sheets in a copy, 2 copies: sheets 1 to 6.
    expect(parts(job({ sheets: [1, 2, 3, 4, 5, 6], sheetCount: 6, copies: 2 }))).toEqual(["whole file", "whole file"]);
    expect(parts(job({ sheets: [1, 2, 3, 4], sheetCount: 4, copies: 4 }))).toEqual(["whole file", "whole file", "whole file", "whole file"]);
  });

  it("picks the right pages of the one-copy file for some sheets of some copies", () => {
    // Sheet 5 is sheet 2 of the second copy.
    expect(parts(job({ sheets: [2, 5], sheetCount: 6, copies: 2 }))).toEqual(["2", "2"]);
    expect(parts(job({ sheets: [2, 3], sheetCount: 3, copies: 1 }))).toEqual(["2-3"]);
    // Both sides: sheet n of a copy is pages 2n - 1 and 2n.
    expect(parts(job({ sheets: [2], sheetCount: 3, doubleSided: true }))).toEqual(["3-4"]);
    expect(parts(job({ sheets: [3, 4, 6], sheetCount: 6, copies: 2, doubleSided: true }))).toEqual(["5-6", "1-2,5-6"]);
  });

  it("a mixed file on the colour printer is sent in order, black and white sheets as black and white", () => {
    const plan = printPlan(job({ colour: true, sheets: [1, 2, 3, 4], sheetCount: 4, colourSheets: [2] }), "P");
    expect(plan.ok && plan.parts.map((part) => [part.pages, part.monochrome])).toEqual([
      ["1", true],
      ["2", false],
      ["3-4", true],
    ]);
  });

  it("each copy of a mixed file gets its own parts, in order", () => {
    // Two copies of 2 sheets. Sheet 2 of each copy is colour: sheets 2 and 4 of the order.
    const plan = printPlan(job({ colour: true, sheets: [1, 2, 3, 4], sheetCount: 4, copies: 2, colourSheets: [2, 4] }), "P");
    expect(plan.ok && plan.parts.map((part) => [part.pages, part.monochrome])).toEqual([
      ["1", true],
      ["2", false],
      ["1", true],
      ["2", false],
    ]);
  });

  it("an all-colour copy is sent whole, in colour", () => {
    const plan = printPlan(job({ colour: true, colourSheets: [1, 2, 3] }), "P");
    expect(plan.ok && plan.parts).toEqual([expect.objectContaining({ monochrome: false })]);
    expect(plan.ok && plan.parts[0]!.pages).toBeUndefined();
  });

  it("on a black and white printer everything is black and white, even sheets the order has in colour", () => {
    // In split mode the black and white printer gets the order's other sheets.
    const plan = printPlan(job({ colour: false, sheets: [1, 3, 4], sheetCount: 4, colourSheets: [2] }), "P");
    expect(plan.ok && plan.parts.map((part) => [part.pages, part.monochrome])).toEqual([["1,3-4", true]]);
  });

  it("refuses a job whose numbers do not add up, instead of guessing", () => {
    expect(printPlan(job({ sheetCount: 5, copies: 2, sheets: [1] }), "P").ok).toBe(false);
    expect(printPlan(job({ copies: 0 }), "P").ok).toBe(false);
    expect(printPlan(job({ sheets: [4], sheetCount: 3 }), "P").ok).toBe(false);
  });

  it("turns sheets into page ranges, never splitting the two sides of one sheet", () => {
    expect(pageRange([1, 2, 3, 7], false)).toBe("1-3,7");
    expect(pageRange([1, 3], true)).toBe("1-2,5-6");
    expect(pageRange([2, 3], true)).toBe("3-6");
    expect(pageRange([5, 1, 5], false)).toBe("1,5");
  });

  it("names the file by order number, so Windows' queue never shows the customer's file name", () => {
    expect(jobFileName(job())).toBe("order-1042-1b2c3d4e.pdf");
  });
});
