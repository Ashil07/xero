import { expect, test, type APIRequestContext } from "@playwright/test";
import type { UploadTicket } from "../lib/upload-api";
import { db, files, savedFile, SHOP } from "./local";

// What someone could try by calling the routes directly, without our page.

const PDF = Buffer.from("%PDF-1.7 test");
const start = (request: APIRequestContext, data: object, token?: string) =>
  request.post("/api/uploads", { data: { shop: SHOP, size: PDF.length, type: "application/pdf", ...data }, headers: header(token) });
const complete = (request: APIRequestContext, path: unknown, token?: string) =>
  request.post("/api/uploads/complete", { data: { path }, headers: header(token) });
const remove = (request: APIRequestContext, path: unknown, token?: string) =>
  request.delete("/api/uploads", { data: { path }, headers: header(token) });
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
  await arrive(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]));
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

test("a file cannot be removed by someone else, or once its print-ready PDF exists", async ({ request }) => {
  const ticket = await ticketFor(request);
  const other = await ticketFor(request);
  await arrive(ticket);
  expect((await complete(request, ticket.path, ticket.orderToken)).status()).toBe(200);
  expect((await remove(request, ticket.path, other.orderToken)).status()).toBe(404);
  expect((await remove(request, ticket.path)).status()).toBe(400);

  const ready = await db.from("order_files").update({ print_ready_path: `${ticket.path}-ready` }).eq("storage_path", ticket.path);
  expect(ready.error).toBeNull();
  expect((await remove(request, ticket.path, ticket.orderToken)).status()).toBe(410);
  expect(await inStorage(ticket.path)).toBe(true);
  await files.remove([ticket.path]);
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
  const big = Buffer.concat([PDF, Buffer.alloc(13 * MB)]);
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
