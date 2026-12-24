// Step S1: print one PDF on one chosen printer.
// Run, for example:
//   pnpm --filter @print-shop/print-agent print:pdf out/print-test.pdf --printer "Test Shop Printer" --colour bw --sides one
// --colour is "bw" or "colour". --sides is "one" or "both". Paper is always A4.

import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
// pdf-to-printer is an older CommonJS package, so Node needs a default import here.
import pdfToPrinter from "pdf-to-printer";
import { toPrintSettings } from "./settings.ts";
import type { Colour, Sides } from "./settings.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    printer: { type: "string" },
    colour: { type: "string", default: "bw" },
    sides: { type: "string", default: "one" },
  },
});

const file = positionals[0];
if (!file || !file.toLowerCase().endsWith(".pdf") || !existsSync(file)) {
  throw new Error("Give the path of an existing PDF file as the first argument.");
}

// Throws if the printer is not allowed, or colour or sides is wrong.
const settings = toPrintSettings({
  printer: values.printer ?? "",
  colour: values.colour as Colour,
  sides: values.sides as Sides,
});

// We show the settings, but not the file name: shop code never logs file names.
console.log("Sending to Windows with these settings:");
console.log(settings);

await pdfToPrinter.print(file, settings);

// This only means Windows accepted the job. Check the paper to know it printed well.
console.log(`Windows accepted the job for "${settings.printer}".`);
