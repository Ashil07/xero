import { expect, test } from "vitest";
import type { OrderSettings } from "@print-shop/shared";
import { layoutSides, type PlacedPage, type Side } from "./layout";
import { placePages, readPageSizes, type SourceFile } from "./place-pages";
import { colourAt, cornersPdf, formPdf, renderPdf, type Pixels } from "./testing/pdfs";

const base: OrderSettings = {
  pagesPerSide: 1,
  rotate: 0,
  pageRange: "",
  copies: 1,
  sides: "single",
  colour: { mode: "colour" },
  marginCode: true,
};
const pdf = (bytes: Buffer): SourceFile => ({ type: "application/pdf", bytes });

async function print(files: SourceFile[], changes: Partial<OrderSettings> = {}) {
  const sizes = (await Promise.all(files.map(readPageSizes))).flat();
  const sides = layoutSides({ ...base, ...changes }, sizes);
  return { sides, pixels: await renderPdf(await placePages(sides, files)) };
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
