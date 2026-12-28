import { describe, expect, it } from "vitest";
import { allowedRealPrinters, readRealSwitch } from "./real-printers.ts";

const HP = "HP Laser MFP 131 133 135-138";
const dev = { isPackaged: false, testPrinters: new Set<string>() };

describe("the real-printer switch", () => {
  it("is off unless set, and then allows no real printer", () => {
    expect(readRealSwitch(undefined, dev)).toEqual({ state: "off" });
    expect(readRealSwitch("  ;  ", dev)).toEqual({ state: "off" });
    expect(allowedRealPrinters(readRealSwitch(undefined, dev)).size).toBe(0);
  });

  it("allows exactly the printers named, with their full Windows names", () => {
    const on = readRealSwitch(` ${HP} ; Canon LBP2900 `, dev);
    expect(on).toEqual({ state: "on", printers: new Set([HP, "Canon LBP2900"]) });
    expect(allowedRealPrinters(on).has(HP)).toBe(true);
    expect(allowedRealPrinters(on).has("HP Laser MFP")).toBe(false);
  });

  it("is ignored in the installed program", () => {
    const installed = readRealSwitch(HP, { isPackaged: true, testPrinters: new Set() });
    expect(installed.state).toBe("ignored");
    expect(allowedRealPrinters(installed).size).toBe(0);
  });

  it("refuses a printer the test switch also names", () => {
    const both = readRealSwitch("Test Shop Printer", { isPackaged: false, testPrinters: new Set(["Test Shop Printer"]) });
    expect(both.state).toBe("invalid");
    expect(allowedRealPrinters(both).size).toBe(0);
  });
});
