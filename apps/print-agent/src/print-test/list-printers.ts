// Step S1: list the printers Windows knows about on this PC.
// Run: pnpm --filter @print-shop/print-agent print:list

// pdf-to-printer is an older CommonJS package, so Node needs a default import here.
import pdfToPrinter from "pdf-to-printer";
import { ALLOWED_PRINTERS } from "./settings.ts";

const printers = await pdfToPrinter.getPrinters();

console.log(`Found ${printers.length} printer(s):`);
for (const printer of printers) {
  const mark = ALLOWED_PRINTERS.includes(printer.name) ? "  <- allowed for the print test" : "";
  console.log(`- ${printer.name}${mark}`);
}
