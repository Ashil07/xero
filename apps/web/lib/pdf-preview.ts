import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PageSize, Turn } from "./layout";
import type { FileType } from "./upload-rules";

/** Something is wrong with the file itself, so loading it again will not help. */
export class FileProblem extends Error {}

export type OpenedFile = {
  pages: PageSize[];
  /** Draws one page, from 1, into a box on the canvas. All numbers are pixels. */
  draw(page: number, canvas: HTMLCanvasElement, box: { x: number; y: number; width: number; height: number }, turn: Turn): Promise<void>;
  close(): void;
};

export function openFile(file: File, type: FileType): Promise<OpenedFile> {
  return type === "application/pdf" ? openPdf(file) : openImage(file);
}

async function openImage(file: File): Promise<OpenedFile> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new FileProblem("This photo is damaged. Choose another one.");
  }
  return {
    pages: [{ width: bitmap.width, height: bitmap.height }],
    async draw(_page, canvas, box, turn) {
      const context = canvas.getContext("2d")!;
      const swapped = turn === 90 || turn === 270;
      const width = swapped ? box.height : box.width;
      const height = swapped ? box.width : box.height;
      context.save();
      context.translate(box.x + box.width / 2, box.y + box.height / 2);
      context.rotate((turn * Math.PI) / 180);
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, -width / 2, -height / 2, width, height);
      context.restore();
    },
    close: () => bitmap.close(),
  };
}

async function openPdf(file: File): Promise<OpenedFile> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    BinaryDataFactory: PdfjsFiles,
    useWorkerFetch: false,
    verbosity: 0,
  });
  let doc: PDFDocumentProxy;
  try {
    doc = await task.promise;
    const { info } = await doc.getMetadata();
    // It opens here, but the program that makes the print-ready PDF cannot change a protected file.
    if ((info as { EncryptFilterName?: string | null }).EncryptFilterName) throw new FileProblem(LOCKED);
    const pages: PageSize[] = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const { width, height } = (await doc.getPage(number)).getViewport({ scale: 1 });
      pages.push({ width, height });
    }
    return { pages, draw: (...args) => drawPdfPage(doc, ...args), close: () => void task.destroy() };
  } catch (error) {
    void task.destroy();
    if (error instanceof FileProblem) throw error;
    const name = error instanceof Error ? error.name : "";
    if (name === "PasswordException") throw new FileProblem(LOCKED);
    if (["InvalidPDFException", "FormatError", "UnknownErrorException"].includes(name)) throw new FileProblem(DAMAGED);
    throw error;
  }
}

const LOCKED = "This PDF is locked. Open it, choose Print, then Save as PDF, and choose the new file here.";
const DAMAGED = "This PDF is damaged and cannot be opened. Choose another one.";

async function drawPdfPage(
  doc: PDFDocumentProxy,
  number: number,
  canvas: HTMLCanvasElement,
  box: { x: number; y: number; width: number; height: number },
  turn: Turn,
): Promise<void> {
  const page = await doc.getPage(number);
  const rotation = (page.rotate + turn) % 360;
  const scale = box.width / page.getViewport({ scale: 1, rotation }).width;
  const viewport = page.getViewport({ scale, rotation });
  // PDF.js clears what it draws on, so each page gets its own canvas first.
  const own = document.createElement("canvas");
  own.width = Math.max(1, Math.round(viewport.width));
  own.height = Math.max(1, Math.round(viewport.height));
  // "print" shows what a printer gets, for example without notes that are only for the screen.
  await page.render({ canvas: own, viewport, intent: "print" }).promise;
  canvas.getContext("2d")!.drawImage(own, box.x, box.y, box.width, box.height);
  own.width = 0; // Phones are slow to free this memory otherwise.
  page.cleanup();
}

/** Loaded only when the first PDF is chosen, because it is large. The older build also runs on older phones. */
async function loadPdfjs() {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).href;
  return pdfjs;
}

/** Parts that only some PDFs need: scans, exact colours, ticks and symbols. */
const PARTS: Record<string, URL> = {
  "jbig2.wasm": new URL("pdfjs-dist/wasm/jbig2.wasm", import.meta.url),
  "openjpeg.wasm": new URL("pdfjs-dist/wasm/openjpeg.wasm", import.meta.url),
  "qcms_bg.wasm": new URL("pdfjs-dist/wasm/qcms_bg.wasm", import.meta.url),
  "FoxitDingbats.pfb": new URL("pdfjs-dist/standard_fonts/FoxitDingbats.pfb", import.meta.url),
  "FoxitSymbol.pfb": new URL("pdfjs-dist/standard_fonts/FoxitSymbol.pfb", import.meta.url),
};

class PdfjsFiles {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = PARTS[filename];
    if (!url) throw new Error(`PDF.js asked for ${filename}, which is not included.`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load ${filename}.`);
    return new Uint8Array(await response.arrayBuffer());
  }
}
