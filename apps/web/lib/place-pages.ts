import {
  concatTransformationMatrix,
  degrees,
  drawObject,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFImage,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFStream,
  popGraphicsState,
  pushGraphicsState,
  type PDFEmbeddedPage,
  type PDFPage,
} from "pdf-lib";
import type { PageSize, Side } from "./layout";
import type { FileType } from "./upload-rules";

export type SourceFile = { type: FileType; bytes: Uint8Array };
type SourcePage = { size: PageSize; content: PDFEmbeddedPage | PDFImage; ownTurn: number };

/**
 * Builds the PDF for one copy from the same layout that the preview draws. The files must be in the
 * same order as when the layout was made. Step C3 adds the pickup code and saves the result.
 */
export async function placePages(sides: Side[], files: SourceFile[]): Promise<Uint8Array> {
  const output = await PDFDocument.create();
  const sources: SourcePage[] = [];
  for (const file of files) sources.push(...(await readPages(output, file)));

  for (const side of sides) {
    const paper = output.addPage([side.width, side.height]);
    for (const { page, turn, ...box } of side.pages) {
      const { content, ownTurn } = sources[page - 1]!;
      const clockwise = (ownTurn + turn) % 360;
      const swapped = clockwise === 90 || clockwise === 270;
      const left = box.x;
      const bottom = side.height - box.y - box.height; // PDF pages are measured from the bottom.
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
  }
  return output.save();
}

/** The sizes of a file's pages, the way a reader shows them. */
export async function readPageSizes(file: SourceFile): Promise<PageSize[]> {
  return (await readPages(await PDFDocument.create(), file)).map((page) => page.size);
}

async function readPages(output: PDFDocument, file: SourceFile): Promise<SourcePage[]> {
  if (file.type !== "application/pdf") {
    const image = file.type === "image/png" ? await output.embedPng(file.bytes) : await output.embedJpg(file.bytes);
    return [{ size: { width: image.width, height: image.height }, content: image, ownTurn: 0 }];
  }
  const input = await PDFDocument.load(file.bytes);
  const pages = input.getPages();
  const boxes = pages.map((page) => {
    drawAnnotations(page);
    const { x, y, width, height } = page.getCropBox(); // The part of the page that readers show.
    return { left: x, bottom: y, right: x + width, top: y + height };
  });
  const embedded = await output.embedPages(pages, boxes);
  return pages.map((page, index) => {
    const { width, height } = page.getCropBox();
    const ownTurn = ((page.getRotation().angle % 360) + 360) % 360;
    return { size: ownTurn % 180 === 0 ? { width, height } : { width: height, height: width }, content: embedded[index]!, ownTurn };
  });
}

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
