import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { db, files } from "./local";

// Pickup by code, and the 15-minute file cleanup. Collecting a printed order for real is in e2e-pc.
test.describe.configure({ mode: "serial" });

const REPO = path.join(__dirname, "..", "..", "..");

function fakeOrder(online = false): number {
  const printed = execFileSync(process.execPath, ["scripts/fake-order.ts", ...(online ? ["--online"] : []), "--pages", "1"], { cwd: REPO, encoding: "utf8" });
  return Number(/#(\d+)/.exec(printed)![1]);
}
const orderByNumber = async (number: number) =>
  (await db.from("orders").select("id, pickup_code, stage").eq("order_number", number).single()).data as { id: string; pickup_code: string; stage: string };

async function signIn(browser: Browser, email = "staff@sample.test"): Promise<Page> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const page = await context.newPage();
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("sample-shop-only");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/shop");
  return page;
}

test("a wrong or unknown pickup code says so", async ({ browser }) => {
  const page = await signIn(browser);
  const pickup = page.getByRole("region", { name: "Pickup" });
  await pickup.getByLabel("Pickup code").fill("K7");
  await pickup.getByRole("button", { name: "Find" }).click();
  await expect(pickup.getByRole("alert")).toHaveText("A pickup code is 4 letters and numbers, like K7P4.");
  // No order in the shop has this code: it uses letters that are never in a code.
  expect((await page.request.get("/api/my-shop/pickup?code=OOOO")).status()).toBe(400);
  // A code no order of the shop has.
  let unused = "";
  for (const candidate of ["ZZZZ", "ZZZY", "ZZZX", "ZZZW", "ZZZV", "ZZZU", "ZZZT", "ZZZS"]) {
    const { data } = await db.from("orders").select("id").eq("pickup_code", candidate).limit(1);
    if (data!.length === 0) {
      unused = candidate;
      break;
    }
  }
  expect(unused, "a code that no order has").not.toBe("");
  await pickup.getByLabel("Pickup code").fill(unused.toLowerCase());
  await pickup.getByRole("button", { name: "Find" }).click();
  await expect(pickup.getByRole("alert")).toContainText(`No order has the code ${unused}`);
  await page.context().close();
});

test("an order that is not printed yet cannot be handed over, even with its code", async ({ browser }) => {
  const order = await orderByNumber(fakeOrder(true));
  const page = await signIn(browser);
  const pickup = page.getByRole("region", { name: "Pickup" });
  await pickup.getByLabel("Pickup code").fill(order.pickup_code.toLowerCase());
  await pickup.getByRole("button", { name: "Find" }).click();
  await expect(pickup).toContainText(/Not printed yet|Still printing/);
  await expect(pickup.getByRole("button", { name: "Collected" })).toHaveCount(0);
  expect((await page.request.post(`/api/my-shop/orders/${order.id}`, { data: { action: "collect", code: order.pickup_code } })).status()).toBe(409);
  // The wrong code is refused before anything else.
  expect((await page.request.post(`/api/my-shop/orders/${order.id}`, { data: { action: "collect", code: "ZZZZ" } })).status()).toBe(400);
  expect((await orderByNumber(Number((await db.from("orders").select("order_number").eq("id", order.id).single()).data!.order_number))).stage).toBe("queued");
  await db.rpc("transition_order", { p_order_id: order.id, p_to: "cancelled", p_reason: "test finished" });
  await page.context().close();
});

test("a finished order is found by its code, with the money to give back", async ({ browser }) => {
  const number = fakeOrder();
  const order = await orderByNumber(number);
  const owner = await signIn(browser, "owner@sample.test");
  expect((await owner.request.post(`/api/my-shop/orders/${order.id}`, { data: { action: "approve" } })).status()).toBe(200);
  expect((await owner.request.post(`/api/my-shop/orders/${order.id}`, { data: { action: "cancel" } })).status()).toBe(200);
  const pickup = owner.getByRole("region", { name: "Pickup" });
  await pickup.getByLabel("Pickup code").fill(order.pickup_code);
  await pickup.getByRole("button", { name: "Find" }).click();
  await expect(pickup.getByRole("region", { name: `Order ${number}` })).toContainText("Money is being given back");
  // Give it back, so nothing is left waiting.
  const { data: payment } = await db.from("payments").select("id").eq("order_id", order.id).single();
  expect((await owner.request.post(`/api/my-shop/payments/${payment!.id}/returned`, { data: {} })).status()).toBe(200);
  await owner.context().close();
});

test("the cleanup refuses anyone without the secret", async ({ request }) => {
  expect((await request.post("/api/cron/files")).status()).toBe(401);
  expect((await request.post("/api/cron/files", { headers: { authorization: "Bearer not-the-secret" } })).status()).toBe(401);
});

test("the cleanup deletes the whole folder of a cancelled order, even a file the database never knew", async ({ request, browser }) => {
  const number = fakeOrder();
  const order = await orderByNumber(number);
  const page = await signIn(browser, "owner@sample.test");
  expect((await page.request.post(`/api/my-shop/orders/${order.id}`, { data: { action: "reject" } })).status()).toBe(200);
  await page.context().close();
  // A file that arrived after the order ended, with no row in order_files.
  expect((await files.upload(`${order.id}/late-arrival`, Buffer.from("%PDF-late"), { contentType: "application/pdf" })).error).toBeNull();
  expect((await files.list(order.id)).data!.length).toBeGreaterThan(1);

  const answer = await request.post("/api/cron/files", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  expect(answer.status()).toBe(200);
  expect(await answer.json()).toMatchObject({ problems: 0 });
  expect((await files.list(order.id)).data).toEqual([]);
  const { data: rows } = await db.from("order_files").select("deleted_at").eq("order_id", order.id);
  expect(rows!.length).toBeGreaterThan(0);
  expect(rows!.every((row) => row.deleted_at !== null)).toBe(true);

  // Running it twice is safe.
  expect((await request.post("/api/cron/files", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } })).status()).toBe(200);
});
