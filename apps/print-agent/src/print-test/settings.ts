// Step S1: turn the shopkeeper's choices into pdf-to-printer settings.
// This file never prints anything, so it can be tested on any computer.

// The only printers this test may use. If no printer name reaches
// pdf-to-printer it uses the Windows default printer, so we always check.
// Add the shop's real printer here only when you are ready to print on paper.
export const ALLOWED_PRINTERS: readonly string[] = ["Test Shop Printer"];

export type Colour = "bw" | "colour";
export type Sides = "one" | "both";

export type PrintChoice = {
  printer: string;
  colour: Colour;
  sides: Sides;
};

// The exact settings we hand to pdf-to-printer's print().
export type PrintSettings = {
  printer: string;
  monochrome: boolean;
  side: "simplex" | "duplexlong";
  paperSize: "A4";
  scale: "noscale";
  copies: 1;
};

export function toPrintSettings(choice: PrintChoice): PrintSettings {
  if (!ALLOWED_PRINTERS.includes(choice.printer)) {
    throw new Error(
      `Printer "${choice.printer}" is not allowed. Allowed: ${ALLOWED_PRINTERS.join(", ")}`,
    );
  }
  if (choice.colour !== "bw" && choice.colour !== "colour") {
    throw new Error('Colour must be "bw" or "colour".');
  }
  if (choice.sides !== "one" && choice.sides !== "both") {
    throw new Error('Sides must be "one" or "both".');
  }

  return {
    printer: choice.printer,
    monochrome: choice.colour === "bw",
    // "duplexlong" flips on the long edge, which is right for portrait A4.
    side: choice.sides === "both" ? "duplexlong" : "simplex",
    paperSize: "A4",
    // "noscale" prints at true size, so we can see if the edges get cut off.
    scale: "noscale",
    copies: 1,
  };
}
