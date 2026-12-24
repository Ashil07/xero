import { describe, expect, it } from "vitest";
import { jobFileName, mayPrintOn, pageRange, printOptions, type Job } from "./print-settings.ts";

const job = (change: Partial<Job> = {}): Job => ({
  id: "1b2c3d4e-0000-4000-8000-000000000000",
  orderId: "o",
  orderNumber: 1042,
  sheets: [1, 2, 3],
  sheetCount: 3,
  colour: false,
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

  it("the installed program prints on real printers, never on a test printer", () => {
    expect(mayPrintOn({ name: "HP LaserJet", testOnly: false }, true)).toEqual({ ok: true });
    expect(mayPrintOn({ name: "Test Shop Printer", testOnly: true }, true).ok).toBe(false);
  });
});

describe("what is sent to Windows", () => {
  it("always names the printer, uses A4 at true size and one copy", () => {
    expect(printOptions(job(), "Test Shop Printer")).toEqual({
      printer: "Test Shop Printer",
      monochrome: true,
      side: "simplex",
      paperSize: "A4",
      scale: "noscale",
      copies: 1,
    });
  });

  it("colour and both sides follow the job", () => {
    expect(printOptions(job({ colour: true, doubleSided: true }), "P")).toMatchObject({ monochrome: false, side: "duplexlong" });
  });

  it("prints the whole file when the job has every sheet, and only its pages otherwise", () => {
    expect(printOptions(job(), "P").pages).toBeUndefined();
    expect(printOptions(job({ sheets: [2, 3], sheetCount: 3 }), "P").pages).toBe("2-3");
    expect(printOptions(job({ sheets: [2], sheetCount: 3, doubleSided: true }), "P").pages).toBe("3-4");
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
