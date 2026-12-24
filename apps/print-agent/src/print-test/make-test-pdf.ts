// Step S1: make a 3-page A4 test PDF.
// Each page has a large page number, coloured shapes and a thin border
// 10 mm from every edge. If any border line is missing on paper, the printer cut it off.
// Run: pnpm --filter @print-shop/print-agent print:make-pdf

import { mkdirSync, writeFileSync } from "node:fs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const MM = 72 / 25.4; // PDF units are points: 72 per inch, 25.4 mm per inch.
const A4_WIDTH = 210 * MM;
const A4_HEIGHT = 297 * MM;
const BORDER = 10 * MM;
const PAGES = 3;

// Saved inside apps/print-agent/out/, which Git ignores.
const outDir = new URL("../../out/", import.meta.url);
const outFile = new URL("print-test.pdf", outDir);

const pdf = await PDFDocument.create();
const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
const regular = await pdf.embedFont(StandardFonts.Helvetica);

for (let n = 1; n <= PAGES; n++) {
  const page = pdf.addPage([A4_WIDTH, A4_HEIGHT]);

  // Thin border, 10 mm in from each edge.
  page.drawRectangle({
    x: BORDER,
    y: BORDER,
    width: A4_WIDTH - 2 * BORDER,
    height: A4_HEIGHT - 2 * BORDER,
    borderColor: rgb(0, 0, 0),
    borderWidth: 0.5,
  });

  // Large page number in the middle.
  const label = String(n);
  const size = 260;
  page.drawText(label, {
    x: (A4_WIDTH - bold.widthOfTextAtSize(label, size)) / 2,
    y: A4_HEIGHT / 2 - 40,
    size,
    font: bold,
  });

  // Coloured shapes: red circle, green square, blue triangle.
  page.drawCircle({ x: 60 * MM, y: 70 * MM, size: 18 * MM, color: rgb(0.9, 0.1, 0.1) });
  page.drawRectangle({ x: 88 * MM, y: 52 * MM, width: 36 * MM, height: 36 * MM, color: rgb(0.1, 0.7, 0.2) });
  // drawSvgPath measures y downwards from the point we give it.
  page.drawSvgPath(`M 0 0 L ${40 * MM} 0 L ${20 * MM} ${-36 * MM} Z`, {
    x: 132 * MM,
    y: 52 * MM,
    color: rgb(0.1, 0.3, 0.9),
  });

  // Small text inside the border, to read on the printed page.
  const note = `Page ${n} of ${PAGES} · A4 · border is 10 mm from each edge`;
  page.drawText(note, { x: BORDER + 5 * MM, y: BORDER + 5 * MM, size: 10, font: regular });
  page.drawText("TOP", { x: A4_WIDTH / 2 - 10, y: A4_HEIGHT - BORDER - 8 * MM, size: 12, font: bold });
}

mkdirSync(outDir, { recursive: true });
writeFileSync(outFile, await pdf.save());
console.log(`Made a ${PAGES}-page A4 test PDF in apps/print-agent/out/`);
