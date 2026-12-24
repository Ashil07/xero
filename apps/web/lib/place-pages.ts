import type { OrderSettings } from "@print-shop/shared";
import {
  concatTransformationMatrix,
  degrees,
  drawObject,
  ParseSpeeds,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFImage,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  PDFRef,
  PDFStream,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingGrayscaleColor,
  StandardFonts,
  type PDFEmbeddedPage,
  type PDFPage,
} from "pdf-lib";
import { DAMAGED_PDF, DAMAGED_PHOTO, FileProblem, LOCKED_PDF } from "./file-problem";
import { layoutSides, type PageSize, type Side } from "./layout";
import type { FileType } from "./upload-rules";

export type SourceFile = { type: FileType; bytes: Uint8Array };
type SourcePage = { size: PageSize; content: PDFEmbeddedPage | PDFImage; ownTurn: number };

const CODE_SIZE = 8;
/** A small PNG file can hold a picture too big for the server's memory. A4 needs about 9 million. */
const MAX_PIXELS = 40_000_000;

/**
 * Makes the PDF that the shop's PC prints, from the same layout that the preview draws. It holds one
 * copy. For printing on both sides, sheet n is always pages 2n - 1 and 2n, with a blank back if needed.
 */
export async function printReadyPdf(files: SourceFile[], settings: OrderSettings, pickupCode: string): Promise<Uint8Array> {
  const output = await PDFDocument.create();
  const font = await output.embedFont(StandardFonts.Helvetica);
  const sources: SourcePage[] = [];
  for (const file of files) sources.push(...(await readPages(output, file)));
  const sides = layoutSides(settings, sources.map((source) => source.size));

  sides.forEach((side, index) => {
    const paper = output.addPage([side.width, side.height]);
    if (!side.colour) startGrey(paper);
    for (const placed of side.pages) placePage(paper, placed, sources[placed.page - 1]!);
    if (!side.colour) finishGrey(paper);
    if (side.code) {
      const text = `${pickupCode} · ${index + 1}/${sides.length}`;
      const x = side.code.x - font.widthOfTextAtSize(text, CODE_SIZE) / 2;
      paper.drawText(text, { x, y: side.height - side.code.y - CODE_SIZE / 3, size: CODE_SIZE, font });
    }
    const hasBack = side.back || sides[index + 1]?.back;
    if (settings.sides === "double" && !hasBack) output.addPage([side.width, side.height]);
  });
  return output.save();
}

/** The sizes of a file's pages, the way a reader shows them. Throws a FileProblem if it cannot be printed. */
export async function readPageSizes(file: SourceFile): Promise<PageSize[]> {
  return (await readPages(await PDFDocument.create(), file)).map((page) => page.size);
}

function placePage(paper: PDFPage, { turn, ...box }: Side["pages"][number], { content, ownTurn }: SourcePage): void {
  const clockwise = (ownTurn + turn) % 360;
  const swapped = clockwise === 90 || clockwise === 270;
  const left = box.x;
  const bottom = paper.getHeight() - box.y - box.height; // PDF pages are measured from the bottom.
  // pdf-lib turns content around its bottom left corner, so the corner moves to keep it in the box.
  const position = {
    x: clockwise === 180 || clockwise === 270 ? left + box.width : left,
    y: clockwise === 90 || clockwise === 180 ? bottom + box.height : bottom,
    width: swapped ? box.height : box.width,
    height: swapped ? box.width : box.height,
    rotate: degrees(-clockwise),
  };
  if (content instanceof PDFImage) paper.drawImage(content, position);
  else paper.drawPage(content, position);
}

/**
 * Takes the colour out of a side that is charged as black and white. A sheet with colour on one side
 * is printed in colour, so its other side has to be grey in the file itself.
 */
function startGrey(paper: PDFPage): void {
  const { context } = paper.doc;
  paper.node.set(PDFName.of("Group"), context.obj({ Type: "Group", S: "Transparency", CS: "DeviceRGB", I: true }));
  paper.drawRectangle({ x: 0, y: 0, width: paper.getWidth(), height: paper.getHeight(), color: rgb(1, 1, 1) });
}

function finishGrey(paper: PDFPage): void {
  // "Saturation" keeps how light everything is, but takes how colourful it is from this grey.
  const state = paper.node.newExtGState("Grey", paper.doc.context.obj({ Type: "ExtGState", BM: "Saturation" }));
  const area = [0, 0, paper.getWidth(), paper.getHeight()].map((value) => PDFNumber.of(value));
  paper.pushOperators(
    pushGraphicsState(),
    PDFOperator.of(PDFOperatorNames.SetGraphicsStateParams, [state]),
    setFillingGrayscaleColor(0.5),
    PDFOperator.of(PDFOperatorNames.AppendRectangle, area),
    PDFOperator.of(PDFOperatorNames.FillNonZero),
    popGraphicsState(),
  );
}

async function readPages(output: PDFDocument, file: SourceFile): Promise<SourcePage[]> {
  const isPdf = file.type === "application/pdf";
  let pages: SourcePage[];
  try {
    pages = isPdf ? await readPdf(output, file.bytes) : [await readPhoto(output, file)];
  } catch (error) {
    if (error instanceof FileProblem) throw error;
    // Every locked PDF says so in a part that is not locked itself.
    if (isPdf && Buffer.from(file.bytes).includes("/Encrypt")) throw new FileProblem(LOCKED_PDF);
    throw new FileProblem(isPdf ? DAMAGED_PDF : DAMAGED_PHOTO);
  }
  const usable = pages.length > 0 && pages.every(({ size }) => size.width > 0 && size.height > 0 && Number.isFinite(size.width * size.height));
  if (!usable) throw new FileProblem(isPdf ? DAMAGED_PDF : DAMAGED_PHOTO);
  return pages;
}

async function readPhoto(output: PDFDocument, { type, bytes }: SourceFile): Promise<SourcePage> {
  if (type === "image/png") {
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (header.getUint32(16) * header.getUint32(20) > MAX_PIXELS) throw new FileProblem("This photo is too large. Choose a smaller one.");
  }
  const image = type === "image/png" ? await output.embedPng(bytes) : await output.embedJpg(bytes);
  return { size: { width: image.width, height: image.height }, content: image, ownTurn: 0 };
}

async function readPdf(output: PDFDocument, bytes: Uint8Array): Promise<SourcePage[]> {
  const input = await PDFDocument.load(bytes, { parseSpeed: ParseSpeeds.Fastest, updateMetadata: false });
  const pages = input.getPages();
  const boxes = pages.map((page) => {
    // An empty page can have no content at all, which pdf-lib does not accept.
    if (!page.node.Contents()) page.node.set(PDFName.of("Contents"), input.context.register(input.context.stream("")));
    drawAnnotations(page);
    return visibleBox(page);
  });
  const embedded = await output.embedPages(pages, boxes);
  return pages.map((page, index) => {
    const { left, right, bottom, top } = boxes[index]!;
    const [width, height] = [right - left, top - bottom];
    const ownTurn = ((page.getRotation().angle % 360) + 360) % 360;
    return { size: ownTurn % 180 === 0 ? { width, height } : { width: height, height: width }, content: embedded[index]!, ownTurn };
  });
}

/** The part of a page that readers show: its crop box, but never more than the page itself. */
function visibleBox(page: PDFPage) {
  const [media, crop] = [page.getMediaBox(), page.getCropBox()].map(({ x, y, width, height }) => ({
    left: Math.min(x, x + width),
    right: Math.max(x, x + width),
    bottom: Math.min(y, y + height),
    top: Math.max(y, y + height),
  })) as [Edges, Edges];
  const both = {
    left: Math.max(media.left, crop.left),
    right: Math.min(media.right, crop.right),
    bottom: Math.max(media.bottom, crop.bottom),
    top: Math.min(media.top, crop.top),
  };
  return both.right > both.left && both.top > both.bottom ? both : media;
}
type Edges = { left: number; right: number; bottom: number; top: number };

const HIDDEN = 2;
const PRINT = 4;

/**
 * Draws form answers, stamps and highlights into the page itself. They are stored apart from the page,
 * and placing a page leaves them out, so a filled form would print empty.
 */
function drawAnnotations(page: PDFPage): void {
  const annotations = page.node.Annots();
  for (let i = 0; i < (annotations?.size() ?? 0); i++) {
    const annotation = annotations!.lookup(i);
    if (!(annotation instanceof PDFDict)) continue;
    const flags = annotation.lookupMaybe(PDFName.of("F"), PDFNumber)?.asNumber() ?? 0;
    if (flags & HIDDEN || !(flags & PRINT)) continue;
    const look = findAppearance(annotation);
    const rect = readNumbers(annotation.lookup(PDFName.of("Rect")), 4);
    if (!look || !rect) continue;

    const box = readNumbers(look.stream.dict.lookup(PDFName.of("BBox")), 4);
    if (!box) continue;
    const [a, b, c, d, e, f] = readNumbers(look.stream.dict.lookup(PDFName.of("Matrix")), 6) ?? [1, 0, 0, 1, 0, 0];
    const corners = [0, 2].flatMap((x) => [1, 3].map((y) => [box[x]!, box[y]!] as const));
    const xs = corners.map(([x, y]) => a! * x + c! * y + e!);
    const ys = corners.map(([x, y]) => b! * x + d! * y + f!);
    const from = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    if (from.width === 0 || from.height === 0) continue;
    const to = { x: Math.min(rect[0]!, rect[2]!), y: Math.min(rect[1]!, rect[3]!) };
    const scaleX = Math.abs(rect[2]! - rect[0]!) / from.width;
    const scaleY = Math.abs(rect[3]! - rect[1]!) / from.height;

    const name = page.node.newXObject("Annotation", look.ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(scaleX, 0, 0, scaleY, to.x - from.x * scaleX, to.y - from.y * scaleY),
      drawObject(name),
      popGraphicsState(),
    );
  }
}

/** The normal look of an annotation. A tick box has one look for each of its states. */
function findAppearance(annotation: PDFDict): { ref: PDFRef; stream: PDFStream } | null {
  const looks = annotation.lookup(PDFName.of("AP"));
  if (!(looks instanceof PDFDict)) return null;
  let holder = looks;
  let key = PDFName.of("N");
  if (looks.lookup(key) instanceof PDFDict) {
    const state = annotation.lookup(PDFName.of("AS"));
    if (!(state instanceof PDFName)) return null;
    holder = looks.lookup(key) as PDFDict;
    key = state;
  }
  const ref = holder.get(key);
  const stream = holder.lookup(key);
  return ref instanceof PDFRef && stream instanceof PDFStream ? { ref, stream } : null;
}

function readNumbers(value: unknown, count: number): number[] | null {
  if (!(value instanceof PDFArray) || value.size() !== count) return null;
  const numbers = value.asArray().map((_, i) => value.lookup(i));
  return numbers.every((n) => n instanceof PDFNumber) ? numbers.map((n) => (n as PDFNumber).asNumber()) : null;
}
