import { describe, expect, it } from "vitest";
import { checkPrinterChoice, toPrinterRow } from "./printer-use";

const colourDuplex = { problem: null, windowsColour: true, windowsDoubleSided: true };
const plainLaser = { problem: null, windowsColour: false, windowsDoubleSided: false };
const all = { enabled: true, bw: true, colour: true, doubleSided: true };

describe("choosing what a printer is used for", () => {
  it("accepts everything the printer can do", () => {
    expect(checkPrinterChoice(all, colourDuplex)).toEqual({ ok: true, value: all });
  });

  it("refuses colour or both sides when Windows says the printer cannot do them", () => {
    expect(checkPrinterChoice({ ...all, doubleSided: false }, plainLaser)).toMatchObject({ ok: false, error: expect.stringContaining("colour") });
    expect(checkPrinterChoice({ ...all, colour: false }, plainLaser)).toMatchObject({ ok: false, error: expect.stringContaining("both sides") });
    expect(checkPrinterChoice({ enabled: true, bw: true, colour: false, doubleSided: false }, plainLaser).ok).toBe(true);
  });

  it("never switches on a printer that saves a file, a fax or one without A4", () => {
    for (const problem of ["not_paper", "fax", "no_a4"] as const) {
      expect(checkPrinterChoice({ enabled: true, bw: true, colour: false, doubleSided: false }, { ...plainLaser, problem }).ok).toBe(false);
    }
  });

  it("allows switching on a printer that is only out of paper for now", () => {
    expect(checkPrinterChoice({ enabled: true, bw: true, colour: false, doubleSided: false }, { ...plainLaser, problem: "no_paper" }).ok).toBe(true);
  });

  it("allows switching any printer off", () => {
    const off = { enabled: false, bw: true, colour: false, doubleSided: false };
    expect(checkPrinterChoice(off, { ...plainLaser, problem: "not_paper" }).ok).toBe(true);
  });

  it("refuses a printer switched on for nothing", () => {
    expect(checkPrinterChoice({ enabled: true, bw: false, colour: false, doubleSided: false }, plainLaser).ok).toBe(false);
  });

  it("refuses anything that is not a clear yes or no", () => {
    for (const body of [null, {}, { ...all, colour: "yes" }, { ...all, enabled: 1 }, "all"]) {
      expect(checkPrinterChoice(body, colourDuplex).ok).toBe(false);
    }
  });

  it("keeps only the four choices, whatever else is sent", () => {
    const sneaky = { ...all, windows_colour: true, shop_id: "other" };
    expect(checkPrinterChoice(sneaky, colourDuplex)).toEqual({ ok: true, value: all });
    expect(toPrinterRow(all)).toEqual({ enabled: true, can_bw: true, can_colour: true, can_double_sided: true });
  });
});
