import { readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import type { UploadTicket } from "../lib/upload-api";
import { cornersPdf, heavyPdf, inspectPdf } from "../lib/testing/pdfs";
import { db, files, savedFile, SHOP } from "./local";

// What someone could try by calling the routes directly, without our page.

let PDF: Buffer;
test.beforeAll(async () => {
  PDF = await cornersPdf([{}, {}, {}]);
});
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DAwPAfAAcAAf9zbyJlAAAAAElFTkSuQmCC", "base64");

const start = (request: APIRequestContext, data: object, token?: string) =>
  request.post("/api/uploads", { data: { shop: SHOP, size: PDF.length, type: "application/pdf", ...data }, headers: header(token) });
const complete = (request: APIRequestContext, path: unknown, token?: string) =>
  request.post("/api/uploads/complete", { data: { path }, headers: header(token) });
const remove = (request: APIRequestContext, path: unknown, token?: string) =>
  request.delete("/api/uploads", { data: { path }, headers: header(token) });
const price = (request: APIRequestContext, data: object, token?: string) =>
  request.post("/api/orders/price", { data, headers: header(token) });
const prepare = (request: APIRequestContext, data: object, token?: string) =>
  request.post("/api/orders/prepare", { data, headers: header(token) });
const header = (token?: string): Record<string, string> => (token ? { "x-order-token": token } : {});

async function ticketFor(request: APIRequestContext, token?: string): Promise<UploadTicket> {
  const response = await start(request, {}, token);
  expect(response.status()).toBe(201);
  return response.json();
}
/** Puts a file in storage, as a finished upload would. */
async function arrive(ticket: UploadTicket, content = PDF, contentType = "application/pdf") {
  const { error } = await files.uploadToSignedUrl(ticket.path, ticket.signature, content, { contentType });
  expect(error).toBeNull();
}
async function emptyFolder(orderId: string) {
  const { data } = await files.list(orderId);
  await files.remove(data!.map((file) => `${orderId}/${file.name}`));
}
const inStorage = async (path: string) => (await files.list(path.split("/")[0])).data!.some((file) => path.endsWith(file.name));

test("a finished file joins the order once, even if the request repeats", async ({ request }) => {
  const ticket = await ticketFor(request);
  expect((await complete(request, ticket.path, ticket.orderToken)).status()).toBe(404); // Not arrived yet.
  expect(await savedFile(ticket.path)).toBeNull();
  await arrive(ticket);
  const answers = await Promise.all([1, 2, 3].map(() => complete(request, ticket.path, ticket.orderToken)));
  expect(answers.map((answer) => answer.status())).toEqual([200, 200, 200]);
  expect(await savedFile(ticket.path)).toEqual({ mime_type: "application/pdf", order_id: ticket.path.split("/")[0] });
  await files.remove([ticket.path]);
});

test("the real type is saved, and a pretend PDF is deleted", async ({ request }) => {
  const png = await ticketFor(request);
  await arrive(png, PNG);
  expect((await complete(request, png.path, png.orderToken)).status()).toBe(200);
  expect(await savedFile(png.path)).toMatchObject({ mime_type: "image/png" });

  const fake = await ticketFor(request, png.orderToken);
  await arrive(fake, Buffer.from("<html>not a pdf</html>"));
  const answer = await complete(request, fake.path, fake.orderToken);
  expect(answer.status()).toBe(422);
  expect((await answer.json()).message).toContain("not a PDF");
  expect(await savedFile(fake.path)).toBeNull();
  expect(await inStorage(fake.path)).toBe(false);
  await files.remove([png.path]);
});

test("one customer cannot use another customer's file", async ({ request }) => {
  const mine = await ticketFor(request);
  const theirs = await ticketFor(request);
  await arrive(theirs);
  const folder = mine.path.split("/")[0];
  for (const path of [theirs.path, `${folder}/../${theirs.path}`, `${folder}/${"0".repeat(36)}`, "", null]) {
    expect([400, 404]).toContain((await complete(request, path, mine.orderToken)).status());
  }
  expect(await savedFile(theirs.path)).toBeNull();
  await files.remove([theirs.path]);
});

test("a removed file is deleted, and cannot come back", async ({ request }) => {
  const ticket = await ticketFor(request);
  await arrive(ticket);
  expect((await complete(request, ticket.path, ticket.orderToken)).status()).toBe(200);
  for (let times = 0; times < 2; times++) expect((await remove(request, ticket.path, ticket.orderToken)).status()).toBe(200);
  expect(await inStorage(ticket.path)).toBe(false);
  await arrive(ticket); // The upload link still works for a while.
  expect((await complete(request, ticket.path, ticket.orderToken)).status()).toBe(422);
  expect(await inStorage(ticket.path)).toBe(false);
});

test("a file cannot be removed by someone else, or after the order is locked", async ({ request }) => {
  const ticket = await ticketFor(request);
  const other = await ticketFor(request);
  await arrive(ticket);
  expect((await complete(request, ticket.path, ticket.orderToken)).status()).toBe(200);
  expect((await remove(request, ticket.path, other.orderToken)).status()).toBe(404);
  expect((await remove(request, ticket.path)).status()).toBe(400);

  expect((await prepare(request, { files: [ticket.path], settings }, ticket.orderToken)).status()).toBe(200);
  const orderId = ticket.path.split("/")[0]!;
  expect((await db.from("orders").update({ payment_method: "cash" }).eq("id", orderId)).error).toBeNull();
  expect((await db.rpc("transition_order", { p_order_id: orderId, p_to: "awaiting_approval" })).error).toBeNull();
  expect((await remove(request, ticket.path, ticket.orderToken)).status()).toBe(410);
  expect((await prepare(request, { files: [ticket.path], settings: { ...settings, pageRange: "1" } }, ticket.orderToken)).status()).toBe(410);
  expect(await inStorage(ticket.path)).toBe(true);
  expect((await db.rpc("transition_order", { p_order_id: orderId, p_to: "cancelled" })).error).toBeNull();
  await emptyFolder(orderId);
});

test("a wrong or missing order token is refused", async ({ request }) => {
  const ticket = await ticketFor(request);
  await arrive(ticket);
  expect((await complete(request, ticket.path)).status()).toBe(400);
  expect((await complete(request, ticket.path, "f".repeat(64))).status()).toBe(410);
  expect((await complete(request, ticket.path, "x' or 1=1")).status()).toBe(410);
  expect((await start(request, {}, "f".repeat(64))).status()).toBe(410);
  expect(await savedFile(ticket.path)).toBeNull();
  await files.remove([ticket.path]);
});

test("nothing can be added after an order has expired", async ({ request }) => {
  const ticket = await ticketFor(request);
  await arrive(ticket);
  const { error } = await db.rpc("transition_order", { p_order_id: ticket.path.split("/")[0], p_to: "expired" });
  expect(error).toBeNull();
  const answer = await complete(request, ticket.path, ticket.orderToken);
  expect(answer.status()).toBe(410);
  expect((await answer.json()).code).toBe("closed");
  expect((await start(request, {}, ticket.orderToken)).status()).toBe(410);
  await files.remove([ticket.path]);
});

test("the size limits hold for one file and for the whole order", async ({ request }) => {
  const MB = 1024 * 1024;
  expect((await start(request, { size: 25 * MB + 1 })).status()).toBe(422);
  const first = await ticketFor(request);
  // Both were allowed as tiny files. What really arrives is what counts.
  const second = await ticketFor(request, first.orderToken);
  const big = await heavyPdf(13);
  await arrive(first, big);
  expect((await complete(request, first.path, first.orderToken)).status()).toBe(200);
  expect((await start(request, { size: 13 * MB }, first.orderToken)).status()).toBe(422);
  await arrive(second, big);
  expect((await complete(request, second.path, first.orderToken)).status()).toBe(422);
  expect(await inStorage(second.path)).toBe(false);
  await files.remove([first.path]);
});

test("strange requests are refused, not crashed on", async ({ request }) => {
  expect((await start(request, { type: "text/html" })).status()).toBe(422);
  expect((await start(request, { size: "13" })).status()).toBe(400);
  expect((await start(request, { shop: "no-such-shop" })).status()).toBe(400);
  expect((await start(request, { shop: null })).status()).toBe(400);
  expect((await request.post("/api/uploads", { data: "not json" })).status()).toBe(400);
});

const settings = { pagesPerSide: 1, rotate: 0, pageRange: "", copies: 1, sides: "single", oneSidePages: [], colour: { mode: "bw" }, marginCode: true };

test("the server counts the pages and works out the price itself", async ({ request }) => {
  const ticket = await ticketFor(request);
  const ask = (data: object) => price(request, { files: [ticket.path], settings, ...data }, ticket.orderToken);
  expect((await ask({})).status()).toBe(422); // Not checked by the server yet.
  await arrive(ticket);
  expect((await complete(request, ticket.path, ticket.orderToken)).status()).toBe(200);

  const honest = await ask({});
  expect(honest.status()).toBe(200);
  expect(await honest.json()).toEqual({
    totalPaise: 600,
    lines: [{ kind: "bw", rate: "single", sides: 3, ratePaise: 200, totalPaise: 600 }],
    sheetCount: 3,
    pageCount: 3,
  });
  const cheat = { totalPaise: 1, total_paise: 1, pageCount: 1, page_count: 1, rates: [], sheetCount: 1 };
  expect(await (await ask({ ...cheat, settings: { ...settings, ...cheat } })).json()).toMatchObject({ totalPaise: 600 });
  for (const wrong of [{ copies: -1 }, { copies: 0.01 }, { pageRange: "4" }, { colour: null }]) {
    expect((await ask({ settings: { ...settings, ...wrong } })).status()).toBe(422);
  }
  await files.remove([ticket.path]);
});

test("a price is given only for the customer's own files that are still there", async ({ request }) => {
  const mine = await ticketFor(request);
  const theirs = await ticketFor(request);
  for (const ticket of [mine, theirs]) {
    await arrive(ticket);
    expect((await complete(request, ticket.path, ticket.orderToken)).status()).toBe(200);
  }
  const ask = async (paths: unknown, token: string | undefined = mine.orderToken) => (await price(request, { files: paths, settings }, token)).status();
  expect(await ask([mine.path])).toBe(200);
  expect(await ask([mine.path, theirs.path])).toBe(422);
  expect(await ask([mine.path, mine.path])).toBe(400);
  for (const strange of [[], null, "x", [null], Array(11).fill(mine.path)]) expect(await ask(strange)).toBe(400);
  expect((await price(request, { files: [mine.path], settings })).status()).toBe(400);
  expect(await ask([mine.path], "f".repeat(64))).toBe(410);
  expect((await remove(request, mine.path, mine.orderToken)).status()).toBe(200);
  expect(await ask([mine.path])).toBe(422);
  await files.remove([theirs.path]);
});

test("the server itself refuses locked, damaged and very long PDFs", async ({ request }) => {
  const locked = readFileSync(path.join(__dirname, "fixtures", "no-editing.pdf"));
  const long = await cornersPdf(Array(201).fill({ width: 50, height: 70 }));
  for (const [content, message] of [[locked, "locked"], [Buffer.from("%PDF-1.7 nothing"), "damaged"], [long, "201 pages"]] as const) {
    const ticket = await ticketFor(request);
    await arrive(ticket, content);
    const answer = await complete(request, ticket.path, ticket.orderToken);
    expect(answer.status()).toBe(422);
    expect((await answer.json()).message).toContain(message);
    expect(await inStorage(ticket.path)).toBe(false);
  }
});

/** What is saved for an order: its price, and its print-ready PDF. */
async function savedPlan(orderId: string) {
  const order = await db.from("orders").select("pickup_code, total_paise, sheet_count, settings").eq("id", orderId).single();
  const rows = await db.from("order_files").select("storage_path, print_ready_path, sha256").eq("order_id", orderId).is("deleted_at", null);
  const [ready, ...more] = rows.data!.filter((row) => row.print_ready_path);
  expect(more).toEqual([]);
  if (!ready) return { ...order.data!, pdf: null };
  const { data } = await files.download(ready.print_ready_path);
  const bytes = Buffer.from(await data!.arrayBuffer());
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(ready.sha256);
  return { ...order.data!, pdf: await inspectPdf(bytes) };
}

test("the server's own price is saved with the final PDF, whatever the browser sends", async ({ request }) => {
  const ticket = await ticketFor(request);
  const orderId = ticket.path.split("/")[0]!;
  await arrive(ticket);
  expect((await complete(request, ticket.path, ticket.orderToken)).status()).toBe(200);
  const go = (changes: object) => prepare(request, { files: [ticket.path], totalPaise: 1, settings: { ...settings, totalPaise: 1, ...changes } }, ticket.orderToken);

  expect(await (await go({})).json()).toMatchObject({ totalPaise: 600 });
  const first = await savedPlan(orderId);
  expect(first).toMatchObject({ total_paise: 600, sheet_count: 3, settings });
  expect(first.pdf!.map((page) => page.text)).toEqual([1, 2, 3].map((n) => `${first.pickup_code} · ${n}/3`));

  // Several at once: whichever is saved last, its price and PDF belong together.
  const answers = await Promise.all(["1", "1-2", "", "2"].map((pageRange) => go({ pageRange })));
  expect(answers.map((answer) => answer.status())).toEqual([200, 200, 200, 200]);
  const last = await savedPlan(orderId);
  expect(last.pdf).toHaveLength(last.sheet_count);
  expect(last.total_paise).toBe(200 * last.sheet_count);
  expect((await files.list(orderId)).data).toHaveLength(2); // The original and one PDF.

  // Removing the file takes the PDF with it, and then nothing can be paid for.
  expect((await remove(request, ticket.path, ticket.orderToken)).status()).toBe(200);
  expect((await files.list(orderId)).data).toEqual([]);
  await db.from("orders").update({ payment_method: "cash" }).eq("id", orderId);
  expect((await db.rpc("transition_order", { p_order_id: orderId, p_to: "awaiting_approval" })).error?.code).toBe("23514");
});
