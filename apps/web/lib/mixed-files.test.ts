import { describe, expect, it } from "vitest";
import { twoPilesWarning } from "./mixed-files";

describe("two piles of paper", () => {
  it("warns for a mixed file printed in split mode", () => {
    expect(twoPilesWarning({ mixedFileMode: "split", colourSheets: [2], sheetCount: 4 })).toContain("Two piles");
  });

  it("does not warn when everything comes out of one printer", () => {
    expect(twoPilesWarning({ mixedFileMode: "colour_printer", colourSheets: [2], sheetCount: 4 })).toBeNull();
    expect(twoPilesWarning({ mixedFileMode: "split", colourSheets: [], sheetCount: 4 })).toBeNull();
    expect(twoPilesWarning({ mixedFileMode: "split", colourSheets: [1, 2, 3, 4], sheetCount: 4 })).toBeNull();
  });
});
