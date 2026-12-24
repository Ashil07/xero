import { randomBytes } from "node:crypto";
import { degrees, PDFDocument, PDFName, rgb, StandardFonts, type RGB } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

// Makes PDFs for tests, and turns PDFs into pixels.

export const RED = rgb(1, 0, 0);
export const GREEN = rgb(0, 0.6, 0);
export const BLUE = rgb(0, 0, 1);
export const YELLOW = rgb(1, 1, 0);

type TestPage = {
  width?: number;
  height?: number;
  /** The file's own rotation. */
  rotation?: number;
  /** Adds a black border that a reader does not show, because it is cropped away. */
  crop?: number;
  /** Top left, top right, bottom left, bottom right. */
  corners?: [RGB, RGB, RGB, RGB];
};

/** Each page has a different colour in every corner, so any wrong turn or place shows. */
export async function cornersPdf(pages: TestPage[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (const { width = 595, height = 842, rotation = 0, crop = 0, corners = [RED, GREEN, BLUE, YELLOW] } of pages) {
    const page = doc.addPage([width + 2 * crop, height + 2 * crop]);
    if (crop) {
      page.drawRectangle({ x: 0, y: 0, width: width + 2 * crop, height: height + 2 * crop, color: rgb(0, 0, 0) });
      page.setCropBox(crop, crop, width, height);
    }
    corners.forEach((color, i) => {
      page.drawRectangle({
        x: crop + (i % 2) * (width / 2),
        y: crop + (i < 2 ? height / 2 : 0),
        width: width / 2,
        height: height / 2,
        color,
      });
    });
    page.setRotation(degrees(rotation));
  }
  return Buffer.from(await doc.save());
}

/** A form with one answer that fills the top half of the page in red, and one tick box. */
export async function formPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const form = doc.getForm();
  const answer = form.createTextField("name");
  answer.setText("Answer");
  answer.addToPage(page, { x: 0, y: 421, width: 595, height: 421, backgroundColor: RED, font: await doc.embedFont(StandardFonts.Helvetica) });
  const tick = form.createCheckBox("agree");
  tick.addToPage(page, { x: 200, y: 100, width: 200, height: 200, backgroundColor: BLUE, borderWidth: 0 });
  return Buffer.from(await doc.save());
}

/** Two pages: the first has nothing on it at all, the second has the usual corners. */
export async function blankPagePdf(): Promise<Buffer> {
  const doc = await PDFDocument.load(await cornersPdf([{}, {}]));
  doc.getPage(0).node.delete(PDFName.of("Contents"));
  return Buffer.from(await doc.save());
}

/** The words on each page, and how colourful its most colourful point is, from 0 to 255. */
export async function inspectPdf(bytes: Uint8Array): Promise<{ text: string; colour: number }[]> {
  const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const pixels = await renderPdf(bytes);
  return Promise.all(
    pixels.map(async ({ data }, index) => {
      const { items } = await (await doc.getPage(index + 1)).getTextContent();
      let colour = 0;
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
        colour = Math.max(colour, Math.max(r, g, b) - Math.min(r, g, b));
      }
      return { text: items.map((item) => ("str" in item ? item.str : "")).join(""), colour };
    }),
  );
}

/** A real one-page PDF with random data inside, so it cannot be made smaller on the way. */
export async function heavyPdf(megabytes: number): Promise<Buffer> {
  const doc = await PDFDocument.load(await cornersPdf([{}]));
  doc.context.register(doc.context.stream(randomBytes(megabytes * 1024 * 1024)));
  return Buffer.from(await doc.save());
}

export type Pixels = { width: number; height: number; data: Uint8ClampedArray };

/** Renders every page of a PDF, as a printer would see it. */
export async function renderPdf(bytes: Uint8Array, width = 300): Promise<Pixels[]> {
  const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const result: Pixels[] = [];
  for (let number = 1; number <= doc.numPages; number++) {
    const page = await doc.getPage(number);
    const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
    const height = Math.round(viewport.height);
    // Outside a browser, PDF.js brings its own canvas.
    const { canvas, context } = (doc.canvasFactory as { create(w: number, h: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } }).create(width, height);
    await page.render({ canvas, canvasContext: context, viewport, intent: "print" }).promise;
    result.push({ width, height, data: context.getImageData(0, 0, width, height).data });
  }
  return result;
}

/** The colour at a place given as parts of the width and height, from the top left. */
export function colourAt({ width, height, data }: Pixels, x: number, y: number): string {
  const i = (Math.floor(y * height) * width + Math.floor(x * width)) * 4;
  const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!].map((value) => value > 100);
  if (r && g && b) return "white";
  if (r && g) return "yellow";
  return r ? "red" : g ? "green" : b ? "blue" : "black";
}
