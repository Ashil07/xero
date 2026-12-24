import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { cornersPdf, heavyPdf } from "../lib/testing/pdfs";
import { files, savedFile, SHOP } from "./local";

const MB = 1024 * 1024;
const PIECE = 6 * MB;

const bigPdf = async () => ({ name: "my-private-file.pdf", mimeType: "application/pdf", buffer: await heavyPdf(20) });

/** A connection of about 4 MB a second that can be cut. */
async function controlInternet(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  const set = (offline: boolean) =>
    cdp.send("Network.emulateNetworkConditions", { offline, latency: 20, downloadThroughput: -1, uploadThroughput: 4 * MB });
  await set(false);
  return { cut: () => set(true), restore: () => set(false) };
}

/** Watches what the page sends to storage. */
function watchUpload(page: Page) {
  const seen = { started: 0, offsets: [] as number[], path: "", requests: "" };
  page.on("request", (request) => {
    seen.requests += `${request.url()} ${JSON.stringify(request.headers())}`;
    if (!request.url().includes("/upload/resumable")) return;
    if (request.method() === "POST") seen.started++;
    if (request.method() === "PATCH") seen.offsets.push(Number(request.headers()["upload-offset"]));
  });
  page.on("response", async (response) => {
    if (response.url().endsWith("/api/uploads") && response.ok()) seen.path = (await response.json()).path;
  });
  return seen;
}

async function expectStored(path: string, content: Buffer) {
  const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
  const { data } = await files.download(path);
  expect(hash(Buffer.from(await data!.arrayBuffer()))).toBe(hash(content));
  expect(await savedFile(path)).toMatchObject({ mime_type: "application/pdf" });
  await files.remove([path]);
}

const bar = (page: Page) => page.getByRole("progressbar");
const percent = async (page: Page) => Number(await bar(page).getAttribute("aria-valuenow"));

test("a 20 MB PDF continues after the internet drops", async ({ page }) => {
  const internet = await controlInternet(page);
  const seen = watchUpload(page);
  const pdf = await bigPdf();
  await page.goto(`/s/${SHOP}`);
  await expect(page.getByRole("heading", { name: "Sample Shop" })).toBeVisible();
  await page.locator("input[type=file]").setInputFiles(pdf);

  await expect.poll(() => percent(page), { timeout: 20_000 }).toBeGreaterThan(40); // Past the first 6 MB piece.
  await internet.cut();
  await expect(page.getByText(/No internet\. Stopped at \d+%/)).toBeVisible();
  await page.waitForTimeout(8000);
  await expect(page.getByText(/No internet/)).toBeVisible();
  await internet.restore();

  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(seen.started).toBe(1); // Never started again from the beginning.
  expect(seen.offsets.filter((offset) => offset === 0)).toHaveLength(1);
  expect(seen.offsets.at(-1)).toBeGreaterThanOrEqual(2 * PIECE);
  expect(seen.requests).not.toContain("my-private-file");
  await expectStored(seen.path, pdf.buffer);
});

test("an upload continues after the page is reloaded", async ({ page }) => {
  await controlInternet(page);
  const seen = watchUpload(page);
  const pdf = await bigPdf();
  await page.goto(`/s/${SHOP}`);
  await page.locator("input[type=file]").setInputFiles(pdf);
  await expect.poll(() => percent(page), { timeout: 20_000 }).toBeGreaterThan(40);
  await page.reload();
  await expect(page.getByText("Choose this file again to continue.")).toBeVisible();
  await page.locator("input[type=file]").setInputFiles(pdf);

  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(seen.started).toBe(1);
  expect(seen.offsets.filter((offset) => offset === 0)).toHaveLength(1);
  await expectStored(seen.path, pdf.buffer);
});

test("a connection that breaks without saying so is tried again", async ({ page }) => {
  const seen = watchUpload(page);
  let broken = 2;
  await page.route("**/upload/resumable/**", (route) =>
    route.request().method() === "PATCH" && broken-- > 0 ? route.abort("connectionreset") : route.continue(),
  );
  const pdf = await bigPdf();
  await page.goto(`/s/${SHOP}`);
  await page.locator("input[type=file]").setInputFiles(pdf);
  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(seen.started).toBe(1);
  await expectStored(seen.path, pdf.buffer);
});

test("a Word file gets a clear message", async ({ page }) => {
  await page.goto(`/s/${SHOP}`);
  await page.locator("input[type=file]").setInputFiles({ name: "letter.pdf", mimeType: "application/pdf", buffer: Buffer.from("PK word") });
  await expect(page.getByText("This is not a PDF, JPG or PNG.")).toBeVisible();
});

test("a file chosen before the page has finished loading is not lost", async ({ page }) => {
  let release = () => {};
  const loaded = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/*.js*", async (route) => {
    await loaded;
    await route.continue();
  });
  await page.goto(`/s/${SHOP}`, { waitUntil: "commit" });
  await page.locator("input[type=file]").setInputFiles({ name: "early.pdf", mimeType: "application/pdf", buffer: await cornersPdf([{}]) });
  release();
  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible();
});

test("a connection that goes silent is noticed after a minute", async ({ page }) => {
  const seen = watchUpload(page);
  let silent = true;
  await page.route("**/upload/resumable/**", async (route) => {
    if (route.request().method() !== "PATCH" || !silent) return route.continue();
    silent = false; // Never answered.
  });
  await page.clock.install();
  await page.goto(`/s/${SHOP}`);
  await page.locator("input[type=file]").setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: await cornersPdf([{}]) });
  await expect.poll(() => seen.offsets.length).toBe(1);
  await page.clock.fastForward(50_000);
  expect(seen.offsets).toHaveLength(1);
  await page.clock.fastForward(11_000);
  await page.clock.fastForward(2_000); // The short pause before trying again.
  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible();
  expect(seen.started).toBe(1);
});
