import { readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import type { UploadTicket } from "../lib/upload-api";
import { cornersPdf, heavyPdf, inspectPdf } from "../lib/testing/pdfs";
import { db, files, savedFile, SHOP, testShopId } from "./local";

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
const cash = (request: APIRequestContext, data: object, token?: string) =>
  request.post("/api/orders/cash", { data, headers: header(token) });
const status = (request: APIRequestContext, token?: string) => request.get("/api/orders/status", { headers: header(token) });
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

  const orderId = ticket.path.split("/")[0]!;
  const order = { files: [ticket.path], settings, totalPaise: 600 };
  expect(await (await cash(request, order, ticket.orderToken)).json()).toEqual({ placed: true });
  expect((await remove(request, ticket.path, ticket.orderToken)).status()).toBe(410);
  // Asking again, even for something cheaper, changes nothing: the order is already placed.
  const cheaper = { ...order, settings: { ...settings, pageRange: "1" }, totalPaise: 200 };
  expect(await (await cash(request, cheaper, ticket.orderToken)).json()).toEqual({ placed: true });
  expect(await savedPlan(orderId)).toMatchObject({ total_paise: 600, sheet_count: 3 });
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
  const { waitMinutes, ...quote } = await honest.json();
  expect(waitMinutes === null || waitMinutes > 0).toBe(true); // Depends on what is printing now.
  expect(quote).toEqual({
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

/** An order with one 3-page file, ready to be placed. */
async function readyOrder(request: APIRequestContext, shop = SHOP) {
  const response = await start(request, { shop });
  expect(response.status()).toBe(201);
  const ticket: UploadTicket = await response.json();
  await arrive(ticket);
  expect((await complete(request, ticket.path, ticket.orderToken)).status()).toBe(200);
  const place = (changes: object, totalPaise: unknown) =>
    cash(request, { files: [ticket.path], settings: { ...settings, totalPaise: 1, ...changes }, totalPaise }, ticket.orderToken);
  return { ticket, place, token: ticket.orderToken, orderId: ticket.path.split("/")[0]! };
}

test("a cash order is placed only at the server's own price", async ({ request }) => {
  const { place, orderId, token } = await readyOrder(request);
  const wrong = await place({}, 1);
  expect(await wrong.json()).toMatchObject({ placed: false, quote: { totalPaise: 600 } });
  for (const total of [undefined, "600", 6.5]) expect((await place({}, total)).status()).toBe(400);
  expect((await status(request, token)).status()).toBe(404); // Nothing is placed yet.
  expect(await savedPlan(orderId)).toMatchObject({ total_paise: null, pdf: null });

  expect(await (await place({}, 600)).json()).toEqual({ placed: true });
  const saved = await savedPlan(orderId);
  expect(saved).toMatchObject({ total_paise: 600, sheet_count: 3, settings: { ...settings, marginCode: false } });
  expect(saved.pdf!.map((page) => page.text)).toEqual(["", "", ""]); // Our code is never printed.
  expect((await files.list(orderId)).data).toHaveLength(2); // The original and one PDF.

  const view = await (await status(request, token)).json();
  expect(view).toMatchObject({ stage: "awaiting_approval", pickupCode: saved.pickup_code, totalPaise: 600, paid: false, minutesLeft: 15 });
  const jobs = await db.from("print_jobs").select("id").eq("order_id", orderId);
  expect(jobs.data).toEqual([]); // Nothing prints before the shop has the cash.
  await emptyFolder(orderId);
});

test("several taps at once place one order, with a price and PDF that belong together", async ({ request }) => {
  const { place, orderId } = await readyOrder(request);
  const answers = await Promise.all([["1", 200], ["1-2", 400], ["", 600], ["2", 200]].map(([pageRange, total]) => place({ pageRange }, total)));
  for (const answer of answers) expect(await answer.json()).toEqual({ placed: true });
  const saved = await savedPlan(orderId);
  expect(saved.pdf).toHaveLength(saved.sheet_count);
  expect(saved.total_paise).toBe(200 * saved.sheet_count);
  const moves = await db.from("order_events").select("new_stage").eq("order_id", orderId);
  expect(moves.data).toEqual([{ new_stage: "awaiting_approval" }]);
  await emptyFolder(orderId);
});

test("removing a file also removes a PDF that was made from it, and then nothing can be placed", async ({ request }) => {
  const { ticket, place, orderId, token } = await readyOrder(request);
  // As if placing the order had stopped halfway.
  const pdf = `${orderId}/old.pdf`;
  expect((await files.upload(pdf, PDF, { contentType: "application/pdf" })).error).toBeNull();
  await db.from("order_files").update({ print_ready_path: pdf, sha256: "a".repeat(64) }).eq("storage_path", ticket.path);
  expect((await remove(request, ticket.path, token)).status()).toBe(200);
  expect((await files.list(orderId)).data).toEqual([]);
  expect((await place({}, 600)).status()).toBe(422);
});

test("a shop that paused cash or is closed takes no cash orders", async ({ request }) => {
  const always = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ["00:00", "23:59"]]));
  const shops = [
    { slug: "test-cash-paused", name: "Test: cash paused", opening_hours: always, cash_paused: true },
    { slug: "test-closed", name: "Test: closed", opening_hours: {}, cash_paused: false },
  ];
  expect((await db.from("shops").upsert(shops.map((shop) => ({ id: testShopId(shop.slug), ...shop })), { onConflict: "slug" })).error).toBeNull();
  for (const [slug, reason] of [["test-cash-paused", "paused cash"], ["test-closed", "closed now"]] as const) {
    const { place, orderId } = await readyOrder(request, slug);
    const answer = await place({}, 600);
    expect(answer.status()).toBe(422);
    expect((await answer.json()).message).toContain(reason);
    await emptyFolder(orderId);
  }
});

test("an order shows only to its private token, and says no more than it must", async ({ request }) => {
  const { place, orderId, token } = await readyOrder(request);
  await place({}, 600);
  const { data } = await db.from("orders").select("pickup_code, order_number").eq("id", orderId).single();
  for (const guess of [undefined, "", "0".repeat(64), orderId, data!.pickup_code, String(data!.order_number)]) {
    expect((await status(request, guess)).status()).toBe(404);
  }
  const text = await (await status(request, token)).text();
  for (const secret of [token, orderId, "storage", "sha256"]) expect(text).not.toContain(secret);
  await emptyFolder(orderId);
});
