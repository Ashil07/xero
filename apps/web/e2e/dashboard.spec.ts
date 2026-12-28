import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { db } from "./local";

// The dashboard's buttons: approve, reject, cancel, pause and busy. Printing itself is tested in e2e-pc.
test.describe.configure({ mode: "serial" });

const REPO = path.join(__dirname, "..", "..", "..");
const made: string[] = [];

/** Runs the fake order script: a cash order waits for approval, an online one is paid and queued. */
function fakeOrder(online = false, more: string[] = []): { number: number } {
  const printed = execFileSync(process.execPath, ["scripts/fake-order.ts", ...(online ? ["--online"] : []), ...more, "--pages", "1"], { cwd: REPO, encoding: "utf8" });
  const number = Number(/#(\d+)/.exec(printed)![1]);
  return { number };
}
async function orderId(number: number) {
  const id = (await db.from("orders").select("id").eq("order_number", number).single()).data!.id as string;
  made.push(id);
  return id;
}
async function stageOf(id: string) {
  return (await db.from("orders").select("stage").eq("id", id).single()).data!.stage;
}

/** A separate browser for each login, so no test signs out another. */
async function signIn(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const page = await context.newPage();
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("sample-shop-only");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/shop");
  return page;
}

test.afterAll(async () => {
  // Leave nothing waiting that a print program could pick up later.
  for (const id of made) {
    const stage = await stageOf(id);
    if (["awaiting_approval", "queued", "scheduled", "failed"].includes(stage)) await db.rpc("transition_order", { p_order_id: id, p_to: "cancelled", p_reason: "test finished" });
  }
});

test("a cash order waits for approval with no print job, and staff approve it once the cash is taken", async ({ browser }) => {
  const { number } = fakeOrder();
  const id = await orderId(number);
  expect(await stageOf(id)).toBe("awaiting_approval");
  expect((await db.from("print_jobs").select("id").eq("order_id", id)).data).toEqual([]);

  const page = await signIn(browser, "staff@sample.test");
  const card = page.getByRole("list", { name: "New orders" }).getByRole("listitem", { name: `Order ${number}` });
  await expect(card).toContainText(/₹[\d,.]+in cash/);
  await expect(card).toContainText("if the cash is not taken.");
  await expect(page).toHaveTitle(/^\(\d+\) New orders/);

  // Saying no to "Have you taken the cash?" changes nothing.
  page.once("dialog", (dialog) => dialog.dismiss());
  await card.getByRole("button", { name: "Cash taken: print" }).click();
  expect(await stageOf(id)).toBe("awaiting_approval");

  page.once("dialog", (dialog) => {
    expect(dialog.message()).toMatch(/^Have you taken ₹[\d.,]+ in cash for order #\d+\?$/);
    void dialog.accept();
  });
  await card.getByRole("button", { name: "Cash taken: print" }).click();
  await expect(page.getByRole("list", { name: "Printing" }).getByRole("listitem", { name: `Order ${number}` })).toContainText("Waiting to print");
  expect(await stageOf(id)).toBe("queued");
  expect((await db.from("print_jobs").select("stage").eq("order_id", id)).data).toEqual([{ stage: "queued" }]);
  expect((await db.from("payments").select("provider, status").eq("order_id", id)).data).toEqual([{ provider: "cash", status: "paid" }]);
  await page.context().close();
});

test("an order paid online without a code on it shows as paid, and prints only after staff accept it", async ({ browser }) => {
  const { number } = fakeOrder(true, ["--no-code"]);
  const id = await orderId(number);
  expect(await stageOf(id)).toBe("scheduled");
  expect((await db.from("print_jobs").select("id").eq("order_id", id)).data).toEqual([]);

  const page = await signIn(browser, "staff@sample.test");
  const card = page.getByRole("list", { name: "New orders" }).getByRole("listitem", { name: `Order ${number}` });
  await expect(card).toContainText("Paid online");
  await expect(card).toContainText("take no money");
  await card.getByRole("button", { name: "Accept: print now" }).click();
  await expect(page.getByRole("list", { name: "Printing" }).getByRole("listitem", { name: `Order ${number}` })).toContainText("Waiting to print");
  expect((await db.from("print_jobs").select("stage").eq("order_id", id)).data).toEqual([{ stage: "queued" }]);
  await page.context().close();
});

test("rejecting an unpaid cash order cancels it with no refund", async ({ browser }) => {
  const { number } = fakeOrder();
  const id = await orderId(number);
  const page = await signIn(browser, "owner@sample.test");
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toBe(`Reject #${number}?`);
    void dialog.accept();
  });
  await page.getByRole("listitem", { name: `Order ${number}` }).getByRole("button", { name: "Reject" }).click();
  await expect(page.getByRole("listitem", { name: `Order ${number}` })).toHaveCount(0);
  expect((await db.from("orders").select("stage, refund_status").eq("id", id).single()).data).toEqual({ stage: "cancelled", refund_status: "none" });
  await page.context().close();
});

test("cancelling a paid order warns of the refund and marks the money to go back", async ({ browser }) => {
  const { number } = fakeOrder(true);
  const id = await orderId(number);
  const page = await signIn(browser, "staff@sample.test");
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toMatch(/The customer gets ₹[\d.,]+ back\.$/);
    void dialog.accept();
  });
  const row = page.getByRole("listitem", { name: `Order ${number}`, exact: true });
  await expect(row.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
  await row.getByRole("button", { name: "More" }).click();
  await row.getByRole("button", { name: "Cancel order" }).click();
  await expect(row).toHaveCount(0);
  expect((await db.from("orders").select("stage, refund_status").eq("id", id).single()).data).toEqual({ stage: "cancelled", refund_status: "requested" });
  expect((await db.from("payments").select("status").eq("order_id", id)).data).toEqual([{ status: "refund_due" }]);
  await page.context().close();
});

test("a printer can be paused and marked busy for 10 minutes, and shows what Windows reports", async ({ browser }) => {
  const { data: before } = await db.from("printers").select("id, paused, busy_until, problem, device_id").eq("windows_name", "Fake black and white").single();
  const { data: pc } = await db.from("devices").select("last_seen_at").eq("id", before!.device_id).single();
  // The sample PC is a pretend one. Make it look online, as if it had just sent a sign of life.
  await db.from("devices").update({ last_seen_at: new Date().toISOString() }).eq("id", before!.device_id);
  const page = await signIn(browser, "staff@sample.test");
  try {
    const row = page.getByRole("list", { name: "Printers" }).getByRole("listitem", { name: "Fake black and white" });
    await expect(row.getByRole("status")).toHaveText("Printing orders");

    // The PC reports that the printer is paused in Windows. The dashboard must not say "Printing orders".
    await db.from("printers").update({ problem: "paused" }).eq("id", before!.id);
    await page.reload();
    await expect(row.getByRole("status")).toHaveText("Paused in Windows. Open Printers & scanners on the PC and resume it.");
    await db.from("printers").update({ problem: null }).eq("id", before!.id);

    // The PC goes offline.
    await db.from("devices").update({ last_seen_at: null }).eq("id", before!.device_id);
    await page.reload();
    await expect(row.getByRole("status")).toHaveText("Sample PC is offline, so nothing prints");
    await db.from("devices").update({ last_seen_at: new Date().toISOString() }).eq("id", before!.device_id);
    await page.reload();

    await row.getByRole("button", { name: "Pause" }).click();
    await expect(row.getByRole("status")).toHaveText("Paused here");
    expect((await db.from("printers").select("paused").eq("id", before!.id).single()).data!.paused).toBe(true);
    await row.getByRole("button", { name: "Resume" }).click();
    await expect(row.getByRole("status")).toHaveText("Printing orders");

    await row.getByRole("button", { name: "Busy for 10 minutes" }).click();
    await expect(row.getByRole("status")).toContainText("Busy until");
    const busyUntil = (await db.from("printers").select("busy_until").eq("id", before!.id).single()).data!.busy_until as string;
    expect(Math.abs(Date.parse(busyUntil) - Date.now() - 10 * 60_000)).toBeLessThan(60_000);
    await row.getByRole("button", { name: "Not busy any more" }).click();
    await expect(row.getByRole("status")).toHaveText("Printing orders");
  } finally {
    await db.from("printers").update({ paused: before!.paused, busy_until: before!.busy_until, problem: before!.problem }).eq("id", before!.id);
    await db.from("devices").update({ last_seen_at: pc!.last_seen_at }).eq("id", before!.device_id);
    await page.context().close();
  }
});

test("the order buttons refuse what the stage does not allow, strangers and PCs", async ({ browser, request }) => {
  const { number } = fakeOrder(true);
  const id = await orderId(number);
  const page = await signIn(browser, "staff@sample.test");

  // A queued order cannot be approved, reprinted or marked printed.
  for (const action of ["approve", "reprint", "mark-printed"]) {
    expect((await page.request.post(`/api/my-shop/orders/${id}`, { data: { action } })).status()).toBe(409);
  }
  expect((await page.request.post(`/api/my-shop/orders/${id}`, { data: { action: "delete" } })).status()).toBe(400);
  expect((await page.request.post(`/api/my-shop/orders/${crypto.randomUUID()}`, { data: { action: "cancel" } })).status()).toBe(404);
  expect(await stageOf(id)).toBe("queued");

  // Not signed in.
  expect((await request.post(`/api/my-shop/orders/${id}`, { data: { action: "cancel" } })).status()).toBe(401);
  await page.context().close();

  // The shop's PC is not a shop member.
  const pc = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const pcPage = await pc.newPage();
  await pcPage.goto("/shop/login");
  await pcPage.getByLabel("Email").fill("pc@sample.test");
  await pcPage.getByLabel("Password").fill("sample-shop-only");
  await pcPage.getByRole("button", { name: "Sign in" }).click();
  await pcPage.waitForURL(/refused=not-member/);
  expect((await pcPage.request.post(`/api/my-shop/orders/${id}`, { data: { action: "cancel" } })).status()).toBe(403);
  expect(await stageOf(id)).toBe("queued");
  await pc.close();
});

test("cash to give back is listed, and staff mark it given back once", async ({ browser }) => {
  // A cash order that was approved (so the cash was taken) and then cancelled before it printed.
  const { number } = fakeOrder();
  const id = await orderId(number);
  const owner = await signIn(browser, "owner@sample.test");
  expect((await owner.request.post(`/api/my-shop/orders/${id}`, { data: { action: "approve" } })).status()).toBe(200);
  expect((await owner.request.post(`/api/my-shop/orders/${id}`, { data: { action: "cancel" } })).status()).toBe(200);
  await owner.context().close();

  const page = await signIn(browser, "staff@sample.test");
  const refund = page.getByRole("list", { name: "Money to give back" }).getByRole("listitem", { name: `Refund for order ${number}` });
  await expect(refund).toContainText("in cash");
  await expect(refund).toContainText("Give the cash back, then press Money given back.");
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toMatch(/^Have you given ₹[\d.,]+ back to the customer\?$/);
    void dialog.accept();
  });
  await refund.getByRole("button", { name: "Money given back" }).click();
  await expect(refund).toHaveCount(0);
  expect((await db.from("payments").select("status").eq("order_id", id)).data).toEqual([{ status: "refunded" }]);
  expect((await db.from("orders").select("refund_status").eq("id", id).single()).data!.refund_status).toBe("done");

  // Pressing it again, sent directly, changes nothing.
  const { data: payment } = await db.from("payments").select("id").eq("order_id", id).single();
  expect((await page.request.post(`/api/my-shop/payments/${payment!.id}/returned`, { data: {} })).status()).toBe(200);
  expect((await db.from("payments").select("status").eq("order_id", id)).data).toEqual([{ status: "refunded" }]);
  await page.context().close();
});

test("an online refund is left to Razorpay: staff see what to do but cannot mark it given back", async ({ browser }) => {
  const { number } = fakeOrder(true);
  const id = await orderId(number);
  const page = await signIn(browser, "staff@sample.test");
  expect((await page.request.post(`/api/my-shop/orders/${id}`, { data: { action: "cancel" } })).status()).toBe(200);
  await page.reload();
  const refunds = page.getByRole("region", { name: "Money to give back" });
  const refund = refunds.getByRole("listitem", { name: `Refund for order ${number}` });
  // Online refunds are folded together, with one sentence for all that wait for the same reason.
  const group = refunds.getByRole("group").filter({ hasText: `order ${number}` });
  await group.locator("summary").click();
  await expect(refund).toBeVisible();
  await expect(group).toContainText("goes back through Razorpay");
  await expect(refund.getByRole("button", { name: "Money given back" })).toHaveCount(0);
  const { data: payment } = await db.from("payments").select("id").eq("order_id", id).single();
  expect((await page.request.post(`/api/my-shop/payments/${payment!.id}/returned`, { data: {} })).status()).toBe(409);
  expect((await db.from("payments").select("status").eq("order_id", id)).data).toEqual([{ status: "refund_due" }]);
  await page.context().close();
});

test("only the owner can give money back, and only for a printed order", async ({ browser }) => {
  const { number } = fakeOrder(true);
  const id = await orderId(number);
  const staff = await signIn(browser, "staff@sample.test");
  expect((await staff.request.post(`/api/my-shop/orders/${id}`, { data: { action: "refund", reason: "test" } })).status()).toBe(403);
  await staff.context().close();
  const owner = await signIn(browser, "owner@sample.test");
  // Not printed yet: cancel it instead.
  expect((await owner.request.post(`/api/my-shop/orders/${id}`, { data: { action: "refund", reason: "test" } })).status()).toBe(409);
  expect((await db.from("payments").select("status").eq("order_id", id)).data).toEqual([{ status: "paid" }]);
  await owner.context().close();
});

test("each order shows its pages, copies, sides, colour, amount and how it is paid", async ({ browser }) => {
  const printed = execFileSync(process.execPath, ["scripts/fake-order.ts", "--online", "--pages", "3", "--copies", "2", "--double"], { cwd: REPO, encoding: "utf8" });
  const number = Number(/#(\d+)/.exec(printed)![1]);
  await orderId(number);
  const cash = Number(/#(\d+)/.exec(execFileSync(process.execPath, ["scripts/fake-order.ts", "--mixed", "--pages", "2"], { cwd: REPO, encoding: "utf8" }))![1]);
  await orderId(cash);

  const page = await signIn(browser, "staff@sample.test");
  await expect(page.getByRole("listitem", { name: `Order ${number}`, exact: true })).toContainText(/3 pages, 2 copies, both sides, black and white, ₹[\d,.]+ paid online/);
  const card = page.getByRole("list", { name: "New orders" }).getByRole("listitem", { name: `Order ${cash}` });
  await expect(card).toContainText(/2 pages, 1 copy, one side, colour on 1 of 2 sheets/);
  await page.context().close();
});
