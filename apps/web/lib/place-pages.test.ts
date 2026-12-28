import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { OrderSettings } from "@print-shop/shared";
import { layoutSides, type PlacedPage, type Side } from "./layout";
import { DAMAGED_PDF, DAMAGED_PHOTO, LOCKED_PDF } from "./file-problem";
import { printReadyPdf, readPageSizes, type SourceFile } from "./place-pages";
import { blankPagePdf, colourAt, cornersPdf, formPdf, inspectPdf, renderPdf, type Pixels } from "./testing/pdfs";

const base: OrderSettings = {
  pagesPerSide: 1,
  rotate: 0,
  pageRange: "",
  copies: 1,
  sides: "single",
  oneSidePages: [],
  colour: { mode: "colour" },
  marginCode: false,
};
const pdf = (bytes: Buffer): SourceFile => ({ type: "application/pdf", bytes });

async function print(files: SourceFile[], changes: Partial<OrderSettings> = {}) {
  const sizes = (await Promise.all(files.map(readPageSizes))).flat();
  const settings = { ...base, ...changes };
  return { sides: layoutSides(settings, sizes), pixels: await renderPdf(await printReadyPdf(files, settings)) };
}
/** Colours in the corners of a placed page: top left, top right, bottom left, bottom right. */
function corners(pixels: Pixels, side: Side, page: PlacedPage): string[] {
  const at = (x: number, y: number) => colourAt(pixels, (page.x + page.width * x) / side.width, (page.y + page.height * y) / side.height);
  return [at(0.1, 0.1), at(0.9, 0.1), at(0.1, 0.9), at(0.9, 0.9)];
}

const TURNED: Record<number, string[]> = {
  0: ["red", "green", "blue", "yellow"],
  90: ["blue", "red", "yellow", "green"],
  180: ["yellow", "blue", "green", "red"],
  270: ["green", "yellow", "red", "blue"],
};

test("every turn, chosen or from the file itself, puts the right corner in the right place", async () => {
  for (const own of [0, 90, 180, 270])
    for (const rotate of [0, 90, 180, 270] as const) {
      const { sides, pixels } = await print([pdf(await cornersPdf([{ rotation: own }]))], { rotate });
      expect(corners(pixels[0]!, sides[0]!, sides[0]!.pages[0]!), `file ${own}, chosen ${rotate}`).toEqual(TURNED[(own + rotate) % 360]);
    }
});

test("1, 2 and 4 pages per side, with pages of different shapes from two files", async () => {
  const files = [pdf(await cornersPdf([{}, { width: 842, height: 595 }, { width: 300, height: 300 }])), pdf(await cornersPdf([{}, {}]))];
  for (const pagesPerSide of [1, 2, 4] as const) {
    const { sides, pixels } = await print(files, { pagesPerSide });
    expect(pixels).toHaveLength(Math.ceil(5 / pagesPerSide));
    sides.forEach((side, i) => {
      expect(pixels[i]!.width / pixels[i]!.height).toBeCloseTo(side.width / side.height, 1);
      for (const page of side.pages) expect(corners(pixels[i]!, side, page)).toEqual(TURNED[0]);
      expect(colourAt(pixels[i]!, 0.005, 0.5)).toBe("white");
      expect(colourAt(pixels[i]!, 0.5, 0.985)).toBe("white");
    });
  }
});

test("what a reader crops away is not printed", async () => {
  const { sides, pixels } = await print([pdf(await cornersPdf([{ crop: 60 }]))]);
  expect(corners(pixels[0]!, sides[0]!, sides[0]!.pages[0]!)).toEqual(TURNED[0]);
  const black = Array.from({ length: 100 }, (_, i) => colourAt(pixels[0]!, i / 100, i / 100)).filter((colour) => colour === "black");
  expect(black).toEqual([]);
});

test("form answers and tick boxes are printed", async () => {
  const { pixels } = await print([pdf(await formPdf())]);
  expect(colourAt(pixels[0]!, 0.9, 0.1)).toBe("red");
  expect(colourAt(pixels[0]!, 0.5, 0.75)).toBe("blue");
});

test("a PNG photo is placed like a page", async () => {
  // 2 x 1 pixels: red, then blue.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DAwPAfAAcAAf9zbyJlAAAAAElFTkSuQmCC", "base64");
  const { sides, pixels } = await print([{ type: "image/png", bytes: png }]);
  expect(sides[0]!.width).toBeGreaterThan(sides[0]!.height);
  expect([colourAt(pixels[0]!, 0.1, 0.5), colourAt(pixels[0]!, 0.9, 0.5)]).toEqual(["red", "blue"]);
});

test("nothing but the customer's own pages is printed", async () => {
  const files = [pdf(await cornersPdf([{}, {}, {}]))];
  for (const sides of ["single", "double"] as const) {
    const pages = await inspectPdf(await printReadyPdf(files, { ...base, sides, marginCode: true }));
    expect(pages.map((page) => page.text).join("")).toBe("");
  }
});

test("on both sides, sheet n is always pages 2n - 1 and 2n", async () => {
  const files = [pdf(await cornersPdf([{}, {}, {}]))];
  const printed = async (changes: Partial<OrderSettings>) =>
    (await inspectPdf(await printReadyPdf(files, { ...base, sides: "double", ...changes }))).map((page) => (page.colour > 200 ? "page" : "blank"));
  expect(await printed({})).toEqual(["page", "page", "page", "blank"]);
  expect(await printed({ oneSidePages: [1] })).toEqual(["page", "blank", "page", "page"]);
  expect(await printed({ oneSidePages: [2] })).toEqual(["page", "blank", "page", "blank", "page", "blank"]);
  expect(await printed({ pagesPerSide: 2 })).toEqual(["page", "page"]);
});

test("a side that is charged as black and white has no colour in it", async () => {
  const files = [pdf(await cornersPdf([{}, {}, {}]))];
  const colours = async (changes: Partial<OrderSettings>) =>
    (await inspectPdf(await printReadyPdf(files, { ...base, ...changes }))).map((page) => (page.colour > 200 ? "colour" : page.colour));
  // Front and back of the same sheet.
  expect(await colours({ sides: "double", colour: { mode: "selected", pages: [1] } })).toEqual(["colour", 0, 0, 0]);
  expect(await colours({ colour: { mode: "bw" } })).toEqual([0, 0, 0]);
  expect(await colours({ colour: { mode: "colour" } })).toEqual(["colour", "colour", "colour"]);

  // It is grey, not blank: the four corners are still there, and the paper is still white.
  const [page] = await renderPdf(await printReadyPdf(files, { ...base, colour: { mode: "bw" } }));
  const shade = (x: number, y: number) => page!.data[(Math.floor(y * page!.height) * page!.width + Math.floor(x * page!.width)) * 4]!;
  expect(new Set([shade(0.2, 0.2), shade(0.8, 0.2), shade(0.2, 0.7), shade(0.8, 0.7)]).size).toBe(4);
  expect(shade(0.005, 0.5)).toBe(255);
});

test("an empty page is printed as an empty page", async () => {
  const { sides, pixels } = await print([pdf(await blankPagePdf())]);
  expect(colourAt(pixels[0]!, 0.3, 0.3)).toBe("white");
  expect(corners(pixels[1]!, sides[1]!, sides[1]!.pages[0]!)).toEqual(TURNED[0]);
});

test("files that cannot be printed are refused with the right message", async () => {
  const fixture = (name: string) => pdf(readFileSync(new URL(`../e2e/fixtures/${name}`, import.meta.url)));
  await expect(readPageSizes(fixture("password.pdf"))).rejects.toThrow(LOCKED_PDF);
  await expect(readPageSizes(fixture("no-editing.pdf"))).rejects.toThrow(LOCKED_PDF);
  await expect(readPageSizes(pdf(Buffer.from("%PDF-1.7 nothing useful")))).rejects.toThrow(DAMAGED_PDF);
  await expect(readPageSizes({ type: "image/jpeg", bytes: Buffer.from([0xff, 0xd8, 0xff, 0, 1, 2]) })).rejects.toThrow(DAMAGED_PHOTO);
  await expect(readPageSizes({ type: "image/png", bytes: Buffer.from("89504e470d0a1a0a00", "hex") })).rejects.toThrow(DAMAGED_PHOTO);
  const huge = Buffer.from("89504e470d0a1a0a0000000d494844520000ffff0000ffff0802000000", "hex");
  await expect(readPageSizes({ type: "image/png", bytes: huge })).rejects.toThrow("too large");
});
