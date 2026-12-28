import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { OrderSettings } from "@print-shop/shared";
import { printReadyPdf, readPageSizes, type SourceFile } from "../lib/place-pages";
import { cornersPdf, formPdf, renderPdf, type Pixels } from "../lib/testing/pdfs";
import { files, SHOP } from "./local";

const SMALL = 60; // Pictures are compared at this width, so tiny differences in smoothing do not matter.

const upload = (name: string, buffer: Buffer, mimeType = "application/pdf") => ({ name, mimeType, buffer });
const fixture = (name: string) => upload(name, readFileSync(path.join(__dirname, "fixtures", name)));
const paper = (page: Page) => page.locator("[data-ready]");
const input = (page: Page) => page.locator("input[type=file]");

const stored = new Set<string>();
test.beforeEach(async ({ page }) => {
  page.on("response", async (response) => {
    if (response.url().endsWith("/api/uploads") && response.status() === 201) stored.add((await response.json()).path);
  });
  await page.goto(`/s/${SHOP}`);
});
test.afterAll(async () => {
  if (stored.size > 0) await files.remove([...stored]);
});

/** What the preview shows, made small. */
async function previewPixels(page: Page): Promise<Pixels> {
  await expect(paper(page)).toHaveAttribute("data-ready", "true");
  const result = await page.locator("canvas").evaluate((canvas: HTMLCanvasElement, width) => {
    const small = document.createElement("canvas");
    small.width = width;
    small.height = Math.round((width * canvas.height) / canvas.width);
    const context = small.getContext("2d")!;
    context.imageSmoothingQuality = "high";
    context.drawImage(canvas, 0, 0, small.width, small.height);
    return { width, height: small.height, data: [...context.getImageData(0, 0, small.width, small.height).data] };
  }, SMALL);
  return { ...result, data: new Uint8ClampedArray(result.data) };
}
function shrink(big: Pixels): Pixels {
  const width = SMALL;
  const height = Math.round((width * big.height) / big.width);
  const data = new Uint8ClampedArray(width * height * 4);
  const step = big.width / width;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        let count = 0;
        for (let v = Math.floor(y * step); v < Math.min(big.height, (y + 1) * step); v++)
          for (let u = Math.floor(x * step); u < (x + 1) * step; u++, count++) sum += big.data[(v * big.width + u) * 4 + c]!;
        data[(y * width + x) * 4 + c] = sum / count;
      }
  return { width, height, data };
}
/** The part of the picture, from 0 to 1, that clearly differs. */
function difference(a: Pixels, b: Pixels): number {
  if (Math.abs(a.height - b.height) > 1) return 1;
  const length = Math.min(a.data.length, b.data.length);
  let different = 0;
  for (let i = 0; i < length; i += 4) {
    const gap = Math.max(...[0, 1, 2].map((c) => Math.abs(a.data[i + c]! - b.data[i + c]!)));
    if (gap > 90) different++;
  }
  return different / (length / 4);
}

const base: OrderSettings = {
  pagesPerSide: 1,
  rotate: 0,
  pageRange: "",
  copies: 1,
  sides: "single",
  oneSidePages: [],
  colour: { mode: "colour" }, // The preview's canvas is in colour too. The page shows it in grey.
  marginCode: false, // As the page starts.
};

for (const pagesPerSide of [1, 2, 4] as const) {
  test(`the preview matches the PDF with ${pagesPerSide} on each side`, async ({ page }) => {
    const first = await cornersPdf([{}, { width: 842, height: 595 }, { rotation: 90 }, { crop: 60 }, { width: 300, height: 300, rotation: 270 }]);
    const second = await formPdf();
    await input(page).setInputFiles([upload("a.pdf", first), upload("b.pdf", second)]);
    await expect(page.getByText("pages 1 to 5")).toBeVisible();
    await expect(page.getByText("page 6", { exact: false })).toBeVisible();

    const sources: SourceFile[] = [first, second].map((bytes) => ({ type: "application/pdf", bytes }));
    await page.getByRole("group", { name: "Pages on each side" }).getByText(String(pagesPerSide), { exact: true }).click();

    for (const [rotate, label] of [[0, "No"], [90, "Right"]] as const) {
      await page.getByRole("group", { name: "Turn pages" }).getByText(label, { exact: true }).click();
      const printed = (await renderPdf(await printReadyPdf(sources, { ...base, pagesPerSide, rotate }, "K7P4"))).map(shrink);
      const wrong = (await renderPdf(await printReadyPdf(sources, { ...base, pagesPerSide, rotate: 180 }, "K7P4"))).map(shrink);
      expect(printed).toHaveLength(Math.ceil(6 / pagesPerSide));
      for (let i = 0; i < printed.length; i++) {
        const shown = await previewPixels(page);
        expect(difference(shown, printed[i]!), `side ${i + 1}, turned ${rotate}`).toBeLessThan(0.02);
        expect(difference(shown, wrong[i]!)).toBeGreaterThan(0.2); // The comparison does notice mistakes.
        if (i < printed.length - 1) await page.getByRole("button", { name: "Next" }).click();
      }
      while (await page.getByRole("button", { name: "Back" }).isEnabled()) await page.getByRole("button", { name: "Back" }).click();
    }
  });
}

test("settings change the preview, and a wrong one says what to fix", async ({ page }) => {
  await input(page).setInputFiles(upload("a.pdf", await cornersPdf([{}, {}, {}, {}, {}])));
  await expect(page.getByText("Side 1 of 5")).toBeVisible();
  await page.getByText("Both sides", { exact: true }).click();
  await expect(page.getByText("3 sheets of A4 paper")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Sheet 1, back")).toBeVisible();

  await page.getByLabel("Pages to print").fill("2-9");
  await expect(page.getByText("Choose pages between 1 and 5.")).toBeVisible();
  await expect(page.getByText("Fix the setting marked in red to update this.")).toBeVisible();
  await expect(paper(page)).toBeVisible(); // The last good preview stays, so the page does not jump.
  await page.getByLabel("Pages to print").fill("2-3");
  await expect(page.getByText("1 sheet of A4 paper")).toBeVisible();

  await page.getByRole("button", { name: "One copy more" }).click();
  await expect(page.getByText("2 sheets of A4 paper, for 2 copies")).toBeVisible();
  await expect(paper(page).getByText("YOUR CODE")).toBeHidden(); // Only if the customer asks for it.
  await page.getByText("Print my pickup code on my papers").click();
  await expect(paper(page).getByText("YOUR CODE")).toBeVisible();
});

test("after a reload the settings stay, and the file is asked for without a second upload", async ({ page }) => {
  const pdf = upload("a.pdf", await cornersPdf([{}, {}]));
  await input(page).setInputFiles(pdf);
  await page.getByText("Both sides", { exact: true }).click();
  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible();
  await expect(page.getByText("Sheet 1, front")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Sheet 1, front")).toBeVisible();
  await expect(page.getByText("Choose your file again to see it here.")).toBeVisible();

  const requests: string[] = [];
  // The price is asked again, but nothing is uploaded.
  page.on("request", (request) => request.method() !== "GET" && !request.url().endsWith("/price") && requests.push(request.url()));
  await input(page).setInputFiles(pdf);
  await expect(paper(page)).toHaveAttribute("data-ready", "true");
  expect(requests).toEqual([]);
});

for (const name of ["password.pdf", "no-editing.pdf"]) {
  test(`${name} is refused with a next step, and leaves the order`, async ({ page }) => {
    const removed = page.waitForResponse((response) => response.request().method() === "DELETE" && response.ok());
    await input(page).setInputFiles(fixture(name));
    await expect(page.getByText("This PDF is locked.")).toBeVisible();
    // It may be found before anything was uploaded. Then there is nothing to remove.
    await Promise.race([removed, page.waitForTimeout(3000)]);
    await expect(page.getByRole("heading", { name: "Preview" })).toBeHidden();
  });
}

test("damaged files are refused with a next step", async ({ page }) => {
  await input(page).setInputFiles([
    upload("a.pdf", Buffer.from("%PDF-1.7 nothing useful")),
    upload("b.jpg", Buffer.from([0xff, 0xd8, 0xff, 0, 1, 2]), "image/jpeg"),
  ]);
  await expect(page.getByText("This PDF is damaged")).toBeVisible();
  await expect(page.getByText("This photo is damaged")).toBeVisible();
});

test("a scanned PDF in JPEG 2000 is shown", async ({ page }) => {
  await input(page).setInputFiles(fixture("scan-jpeg2000.pdf"));
  const { data, width, height } = await previewPixels(page);
  const middle = (Math.floor(height / 2) * width + width / 2) * 4;
  expect([...data.slice(middle, middle + 3)].map((value) => value > 200)).toEqual([true, false, false]);
});

test("more than 200 pages is stopped before payment", async ({ page }) => {
  await input(page).setInputFiles(upload("a.pdf", await cornersPdf(Array(201).fill({ width: 50, height: 70 }))));
  await expect(page.getByText("This order has 201 pages, and the limit is 200.")).toBeVisible();
});

test("a large photo is made smaller, turned the right way up, and loses its location", async ({ page }) => {
  // The camera saved it lying down, with a note that says to turn it.
  const photo = Buffer.from(
    await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 5000;
      canvas.height = 3000;
      const context = canvas.getContext("2d")!;
      const noise = context.createImageData(5000, 3000);
      for (let i = 0; i < noise.data.length; i++) noise.data[i] = i % 4 === 3 ? 255 : (Math.random() * 60 + (i % 251)) | 0;
      context.putImageData(noise, 0, 0);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.9));
      let text = "";
      const bytes = new Uint8Array(await blob.arrayBuffer());
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(text);
    }),
    "base64",
  );
  // Orientation 6: turn a quarter to the right.
  const exif = Buffer.from("ffe1002245786966000049492a00080000000100120103000100000006000000000000000000", "hex").subarray(0, 36);
  const camera = Buffer.concat([photo.subarray(0, 2), exif, photo.subarray(2)]);
  await input(page).setInputFiles(upload("IMG_1.jpg", camera, "image/jpeg"));
  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible({ timeout: 30_000 });

  const { data } = await files.download([...stored].at(-1)!);
  const sent = Buffer.from(await data!.arrayBuffer());
  expect(sent.length).toBeLessThan(camera.length * 0.7);
  expect(sent.includes("Exif")).toBe(false);
  const [size] = await readPageSizes({ type: "image/jpeg", bytes: sent });
  expect(size).toEqual({ width: 2105, height: 3508 });
});

test("the preview code loads only when it is needed, and can be tried again", async ({ page }) => {
  await page.waitForLoadState("networkidle");
  const loaded: string[] = [];
  let offline = true;
  await page.route(/\.m?js/, (route) => {
    loaded.push(route.request().url());
    return offline ? route.abort() : route.continue();
  });
  await input(page).setInputFiles(upload("a.pdf", await cornersPdf([{}])));
  await expect(page.getByText("The preview did not load.")).toBeVisible();
  expect(loaded.length).toBeGreaterThan(0); // So it was not part of the first page load.
  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible();
  offline = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(paper(page)).toHaveAttribute("data-ready", "true");
});

test("colour is offered only while a colour printer is online", async ({ page }) => {
  await page.route("**/api/shops/*/status", async (route) => {
    const now = await (await route.fetch()).json();
    now.options.colour = { single: online, double: online };
    await route.fulfill({ json: now });
  });
  let online = true;
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event("online")));
  await input(page).setInputFiles(upload("a.pdf", await cornersPdf([{}])));
  await refresh();
  await page.getByText("Colour", { exact: true }).last().click();
  await expect(page.locator("canvas")).not.toHaveClass(/grayscale/);
  online = false;
  await refresh();
  await expect(page.getByText("Colour is not available right now. Choose black and white, or ask at the counter.")).toBeVisible();
  await page.getByText("Black and white", { exact: true }).click();
  await expect(page.locator("canvas")).toHaveClass(/grayscale/);
  await expect(page.getByText("Some pages", { exact: true })).toBeHidden();
});
