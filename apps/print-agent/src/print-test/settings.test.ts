import { describe, expect, it } from "vitest";
import { toPrintSettings } from "./settings.ts";

const printer = "Test Shop Printer";

describe("toPrintSettings", () => {
  it("prints black and white on one side", () => {
    expect(toPrintSettings({ printer, colour: "bw", sides: "one" })).toEqual({
      printer,
      monochrome: true,
      side: "simplex",
      paperSize: "A4",
      scale: "noscale",
      copies: 1,
    });
  });

  it("prints black and white on both sides, flipped on the long edge", () => {
    const settings = toPrintSettings({ printer, colour: "bw", sides: "both" });
    expect(settings.monochrome).toBe(true);
    expect(settings.side).toBe("duplexlong");
  });

  it("prints in colour when asked", () => {
    const settings = toPrintSettings({ printer, colour: "colour", sides: "one" });
    expect(settings.monochrome).toBe(false);
  });

  it("always uses A4 at true size, one copy", () => {
    const settings = toPrintSettings({ printer, colour: "colour", sides: "both" });
    expect(settings.paperSize).toBe("A4");
    expect(settings.scale).toBe("noscale");
    expect(settings.copies).toBe(1);
  });

  it("refuses any printer that is not allowed", () => {
    expect(() => toPrintSettings({ printer: "HP LaserJet", colour: "bw", sides: "one" })).toThrow(
      /not allowed/,
    );
  });

  it("refuses an empty printer name, which would mean the Windows default printer", () => {
    expect(() => toPrintSettings({ printer: "", colour: "bw", sides: "one" })).toThrow(/not allowed/);
  });

  it("refuses unknown colour or sides values", () => {
    // @ts-expect-error: testing a bad value from the command line
    expect(() => toPrintSettings({ printer, colour: "grey", sides: "one" })).toThrow(/Colour/);
    // @ts-expect-error: testing a bad value from the command line
    expect(() => toPrintSettings({ printer, colour: "bw", sides: "three" })).toThrow(/Sides/);
  });
});
