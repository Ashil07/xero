import { describe, expect, it } from "vitest";
import { allowedUse, checkPrinterChoice, toPrinterRow, untickedMessage } from "./printer-use";

const nothingSaved = { bw: true, colour: false, doubleSided: false };
const colourDuplex = { problem: null, windowsColour: true, windowsDoubleSided: true, saved: nothingSaved };
const plainLaser = { problem: null, windowsColour: false, windowsDoubleSided: false, saved: nothingSaved };
const all = { enabled: true, bw: true, colour: true, doubleSided: true };

describe("choosing what a printer is used for", () => {
  it("accepts everything the printer can do", () => {
    expect(checkPrinterChoice(all, colourDuplex)).toEqual({ ok: true, value: all, unticked: [] });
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
    expect(checkPrinterChoice(sneaky, colourDuplex)).toEqual({ ok: true, value: all, unticked: [] });
    expect(toPrinterRow(all)).toEqual({ enabled: true, can_bw: true, can_colour: true, can_double_sided: true });
  });

  it("switching a printer off always works, unticking what Windows no longer reports", () => {
    // Like "Fake colour": saved for colour, but Windows does not report colour.
    const fakeColour = { ...plainLaser, saved: { bw: true, colour: true, doubleSided: true } };
    expect(checkPrinterChoice({ enabled: false, bw: true, colour: true, doubleSided: true }, fakeColour)).toEqual({
      ok: true,
      value: { enabled: false, bw: true, colour: false, doubleSided: false },
      unticked: ["colour", "doubleSided"],
    });
    // Off works even if the page sent a feature that was never saved.
    expect(checkPrinterChoice({ enabled: false, bw: true, colour: true, doubleSided: false }, plainLaser).ok).toBe(true);
  });

  it("keeps a printer on but unticks a saved feature Windows no longer reports", () => {
    const fakeColour = { ...plainLaser, saved: { bw: true, colour: true, doubleSided: false } };
    expect(checkPrinterChoice({ enabled: true, bw: true, colour: true, doubleSided: false }, fakeColour)).toEqual({
      ok: true,
      value: { enabled: true, bw: true, colour: false, doubleSided: false },
      unticked: ["colour"],
    });
  });

  it("refuses to keep a colour-only printer on once Windows no longer reports colour", () => {
    const colourOnly = { ...plainLaser, saved: { bw: false, colour: true, doubleSided: false } };
    expect(checkPrinterChoice({ enabled: true, bw: false, colour: true, doubleSided: false }, colourOnly).ok).toBe(false);
    expect(checkPrinterChoice({ enabled: false, bw: false, colour: true, doubleSided: false }, colourOnly).ok).toBe(true);
  });

  it("explains what was unticked", () => {
    expect(untickedMessage([])).toBeNull();
    expect(untickedMessage(["colour"])).toBe("Windows no longer says this printer can print colour, so it was unticked.");
    expect(untickedMessage(["colour", "doubleSided"])).toBe("Windows no longer says this printer can print colour and both sides, so they were unticked.");
  });

  it("shows only what Windows still allows of a saved choice", () => {
    expect(allowedUse({ bw: true, colour: true, doubleSided: true }, { colour: false, doubleSided: true })).toEqual({
      use: { bw: true, colour: false, doubleSided: true },
      unticked: ["colour"],
    });
  });
});
