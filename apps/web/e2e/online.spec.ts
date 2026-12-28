import { createHmac, randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { cornersPdf } from "../lib/testing/pdfs";
import { changeRefunds, db, files, onlineShop, payAtRazorpay, refundsAtRazorpay } from "./local";

// Paying online, with a fake Razorpay. Every test uses real signatures and the real database rules.

type Shop = Awaited<ReturnType<typeof onlineShop>>;
let shop: Shop;
let otherShop: Shop;
let PDF: Buffer;
const folders: string[] = [];
test.beforeAll(async () => {
  PDF = await cornersPdf([{}, {}, {}]);
  // One pair for each worker, because workers run at the same time.
  const worker = test.info().parallelIndex;
  [shop, otherShop] = await Promise.all([onlineShop(`test-online-${worker}`), onlineShop(`test-online-other-${worker}`)]);
});
test.afterAll(async () => {
  for (const folder of folders) {
    const { data } = await files.list(folder);
    if (data?.length) await files.remove(data.map((file) => `${folder}/${file.name}`));
  }
});

const settings = { pagesPerSide: 1, rotate: 0, pageRange: "", copies: 1, sides: "single", oneSidePages: [], colour: { mode: "bw" }, marginCode: true };

/** An uploaded 3-page file, ready to be ordered for ₹6. */
async function upload(request: APIRequestContext, slug = shop.slug, marginCode = true) {
  const started = await request.post("/api/uploads", { data: { shop: slug, size: PDF.length, type: "application/pdf" } });
  const { path, signature, orderToken } = await started.json();
  folders.push(path.split("/")[0]);
  expect((await files.uploadToSignedUrl(path, signature, PDF, { contentType: "application/pdf" })).error).toBeNull();
  const headers = { "x-order-token": orderToken as string };
  expect((await request.post("/api/uploads/complete", { data: { path }, headers })).status()).toBe(200);
  const place = (method: string) => request.post(`/api/orders/${method}`, { data: { files: [path], settings: { ...settings, marginCode }, totalPaise: 600 }, headers });
  return { id: path.split("/")[0] as string, headers, place };
}
async function waitingOrder(request: APIRequestContext, marginCode = true) {
  const order = await upload(request, shop.slug, marginCode);
  expect(await (await order.place("online")).json()).toEqual({ placed: true });
  const pay = async () => (await (await request.post("/api/orders/pay", { headers: order.headers })).json()).ticket;
  const check = async () => (await request.post("/api/orders/check-payment", { headers: order.headers })).json();
  const view = async () => (await request.get("/api/orders/status", { headers: order.headers })).json();
  return { ...order, pay, check, view, razorpayOrder: (await pay()).orderId as string };
}
function webhook(request: APIRequestContext, razorpayOrder: string, paymentId: string, options: { event?: string; amount?: number; from?: Shop; secret?: string } = {}) {
  const { event = "payment.captured", amount = 600, from = shop, secret = from.webhookSecret } = options;
  const entity = { id: paymentId, order_id: razorpayOrder, amount, currency: "INR", status: "captured" };
  const body = JSON.stringify({ entity: "event", event, payload: { payment: { entity } } });
  const headers = {
    "content-type": "application/json",
    "x-razorpay-signature": createHmac("sha256", secret).update(body).digest("hex"),
    "x-razorpay-event-id": randomUUID(),
  };
  return request.post(`/api/webhooks/razorpay/${from.account}`, { data: Buffer.from(body), headers });
}
const runCheck = (request: APIRequestContext) =>
  request.post("/api/cron/payments", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });

async function stateOf(id: string) {
  const [order, jobs, queued, payments] = await Promise.all([
    db.from("orders").select("stage").eq("id", id).single(),
    db.from("print_jobs").select("id").eq("order_id", id),
    db.from("order_events").select("id").eq("order_id", id).eq("new_stage", "queued"),
    db.from("payments").select("status, amount_paise").eq("order_id", id),
  ]);
  return { stage: order.data!.stage, jobs: jobs.data!.length, timesQueued: queued.data!.length, payments: payments.data! };
}
const QUEUED_ONCE = { stage: "queued", jobs: 1, timesQueued: 1, payments: [{ status: "paid", amount_paise: 600 }] };
const RETURNED = { stage: "expired", jobs: 0, timesQueued: 0, payments: [{ status: "refunded", amount_paise: 600 }] };
async function expire(id: string) {
  expect((await db.rpc("transition_order", { p_order_id: id, p_to: "expired" })).error).toBeNull();
}
const problemOf = async (id: string) => (await db.from("payments").select("refund_problem").eq("order_id", id).single()).data!.refund_problem;
const NOT_PAID = { stage: "awaiting_payment", jobs: 0, timesQueued: 0, payments: [{ status: "created", amount_paise: 600 }] };

test("an online order waits for its payment, and asks for the server's price once", async ({ request }) => {
  const order = await waitingOrder(request);
  expect(await stateOf(order.id)).toEqual(NOT_PAID);
  const ticket = await order.pay();
  expect(ticket).toMatchObject({ key: "rzp_test_fake", orderId: order.razorpayOrder, amountPaise: 600 });
  expect(ticket.secondsLeft).toBeGreaterThan(800);
  expect(JSON.stringify(ticket)).not.toContain("fake-secret");
  expect(await order.check()).toMatchObject({ stage: "awaiting_payment", paid: false });
});

test("a webhook that repeats queues the order exactly once", async ({ request }) => {
  const order = await waitingOrder(request);
  const paymentId = await payAtRazorpay(order.razorpayOrder, 600);
  const events = ["payment.captured", "order.paid", "payment.captured", "order.paid", "payment.captured"];
  const answers = await Promise.all([...events.map((event) => webhook(request, order.razorpayOrder, paymentId, { event })), runCheck(request), order.check()]);
  expect((answers.slice(0, 5) as Awaited<ReturnType<typeof webhook>>[]).map((answer) => answer.status())).toEqual([200, 200, 200, 200, 200]);
  expect(await stateOf(order.id)).toEqual(QUEUED_ONCE);
  expect(await order.pay()).toBeNull(); // Nobody is asked to pay twice.
});

test("without a code on the papers, a paid order waits for the shop, however often the webhook repeats", async ({ request }) => {
  const order = await waitingOrder(request, false);
  const paymentId = await payAtRazorpay(order.razorpayOrder, 600);
  await Promise.all([webhook(request, order.razorpayOrder, paymentId), webhook(request, order.razorpayOrder, paymentId, { event: "order.paid" }), runCheck(request), order.check()]);
  expect(await stateOf(order.id)).toEqual({ stage: "scheduled", jobs: 0, timesQueued: 0, payments: [{ status: "paid", amount_paise: 600 }] });
  expect(await order.view()).toMatchObject({ stage: "scheduled", paid: true });
});

test("a webhook that never comes is found by the 5-minute check, and may still come late", async ({ request }) => {
  const order = await waitingOrder(request);
  const paymentId = await payAtRazorpay(order.razorpayOrder, 600);
  expect((await runCheck(request)).status()).toBe(200);
  expect(await stateOf(order.id)).toEqual(QUEUED_ONCE);
  await runCheck(request);
  expect(await (await webhook(request, order.razorpayOrder, paymentId)).json()).toEqual({ result: "already_confirmed" });
  expect(await stateOf(order.id)).toEqual(QUEUED_ONCE);
});

test("the customer's own page finds the payment too, but is never just believed", async ({ request }) => {
  const order = await waitingOrder(request);
  await payAtRazorpay(order.razorpayOrder, 600, "failed");
  await payAtRazorpay(order.razorpayOrder, 600, "authorized");
  expect(await order.check()).toMatchObject({ stage: "awaiting_payment", paid: false });
  expect(await stateOf(order.id)).toEqual(NOT_PAID);
  await payAtRazorpay(order.razorpayOrder, 600);
  expect(await order.check()).toMatchObject({ stage: "queued", paid: true });
  expect(await stateOf(order.id)).toEqual(QUEUED_ONCE);
});

test("a forged webhook, or one from another shop, does nothing", async ({ request }) => {
  const order = await waitingOrder(request);
  expect((await webhook(request, order.razorpayOrder, "pay_x", { secret: "guess" })).status()).toBe(401);
  expect((await webhook(request, order.razorpayOrder, "pay_x", { secret: otherShop.webhookSecret })).status()).toBe(401);
  // Correctly signed by a shop that knows its own secret, but for an order that is not its own.
  expect(await (await webhook(request, order.razorpayOrder, "pay_x", { from: otherShop })).json()).toEqual({ result: "ignored" });
  expect(await (await webhook(request, "order_unknown", "pay_x")).json()).toEqual({ result: "ignored" });
  expect((await webhook(request, order.razorpayOrder, "pay_x", { from: { ...shop, account: randomUUID() } })).status()).toBe(404);
  expect(await stateOf(order.id)).toEqual(NOT_PAID);
});

test("a wrong amount never prints, and exactly that amount is due back", async ({ request }) => {
  const order = await waitingOrder(request);
  expect(await (await webhook(request, order.razorpayOrder, `pay_${randomUUID()}`, { amount: 100 })).json()).toEqual({ result: "amount_mismatch" });
  expect(await stateOf(order.id)).toEqual({ ...NOT_PAID, payments: [{ status: "refund_due", amount_paise: 100 }] });
});

test("a payment after the order ended never prints, and the customer is told", async ({ request }) => {
  const order = await waitingOrder(request);
  const paymentId = await payAtRazorpay(order.razorpayOrder, 600);
  await expire(order.id);
  await runCheck(request);
  expect(await stateOf(order.id)).toEqual(RETURNED);
  const [refund] = await refundsAtRazorpay(paymentId);
  expect(await order.view()).toMatchObject({ stage: "expired", refund: { state: "sent", amountPaise: 600, reference: refund!.id } });
});

// Refunds -------------------------------------------------------------------------------------

test("a late payment is refunded once, however many checks and webhooks run", async ({ request }) => {
  const order = await waitingOrder(request);
  const paymentId = await payAtRazorpay(order.razorpayOrder, 600);
  await expire(order.id);
  const hook = (event: string) => webhook(request, order.razorpayOrder, paymentId, { event });
  await Promise.all([hook("payment.captured"), hook("order.paid"), hook("payment.captured"), runCheck(request), runCheck(request), runCheck(request)]);
  await expect.poll(() => stateOf(order.id)).toEqual(RETURNED); // A webhook sends the refund after its answer.
  await runCheck(request);
  expect(await refundsAtRazorpay(paymentId)).toMatchObject([{ amount: 600 }]);
});

test("if Razorpay's answer is lost, the refund is found and not sent again", async ({ request }) => {
  const order = await waitingOrder(request);
  const paymentId = await payAtRazorpay(order.razorpayOrder, 600, "captured", "lost");
  await expire(order.id);
  await runCheck(request);
  await runCheck(request);
  await expect.poll(() => stateOf(order.id)).toEqual(RETURNED);
  expect(await refundsAtRazorpay(paymentId)).toHaveLength(1);
});

test("a refund that the shop's balance cannot cover is tried again", async ({ request }) => {
  const order = await waitingOrder(request);
  const paymentId = await payAtRazorpay(order.razorpayOrder, 600, "captured", "low_balance");
  await expire(order.id);
  await runCheck(request);
  await expect.poll(() => problemOf(order.id)).toBe("low_balance");
  expect((await order.view()).refund.state).toBe("coming");
  await changeRefunds(paymentId, { refund: "processed" });
  await runCheck(request);
  await expect.poll(() => stateOf(order.id)).toEqual(RETURNED);
  expect(await refundsAtRazorpay(paymentId)).toHaveLength(1);
});

test("a pending refund is not called sent, and one that fails is left to the shop", async ({ request }) => {
  const order = await waitingOrder(request);
  const paymentId = await payAtRazorpay(order.razorpayOrder, 600, "captured", "pending");
  await expire(order.id);
  await runCheck(request);
  await expect.poll(async () => (await refundsAtRazorpay(paymentId)).length).toBe(1);
  expect((await order.view()).refund).toEqual({ state: "coming", amountPaise: 600, reference: null });

  await changeRefunds(paymentId, { status: "failed" });
  // Any payment that must go back makes the server look at all refunds of the order.
  const second = await payAtRazorpay(order.razorpayOrder, 600);
  expect(await (await webhook(request, order.razorpayOrder, second)).json()).toEqual({ result: "extra_payment" });
  await expect.poll(async () => (await order.view()).refund).toEqual({ state: "shop", amountPaise: 600, reference: null });
  expect(await refundsAtRazorpay(paymentId)).toHaveLength(1);
});

test("a wrong amount goes back exactly, and so does a second payment, while the order stays paid", async ({ request }) => {
  const [wrong, twice] = [await waitingOrder(request), await waitingOrder(request)];
  const small = await payAtRazorpay(wrong.razorpayOrder, 100);
  await webhook(request, wrong.razorpayOrder, small, { amount: 100 });
  await expect.poll(() => refundsAtRazorpay(small)).toMatchObject([{ amount: 100 }]);

  const [first, second] = [await payAtRazorpay(twice.razorpayOrder, 600), await payAtRazorpay(twice.razorpayOrder, 600)];
  await webhook(request, twice.razorpayOrder, first);
  await webhook(request, twice.razorpayOrder, second);
  await expect.poll(() => refundsAtRazorpay(second)).toMatchObject([{ amount: 600 }]);
  expect(await refundsAtRazorpay(first)).toEqual([]);
  expect(await stateOf(twice.id)).toMatchObject({ stage: "queued", jobs: 1 });
});

test("an order that the shop cancels is refunded by the next check", async ({ request }) => {
  const order = await waitingOrder(request);
  const paymentId = await payAtRazorpay(order.razorpayOrder, 600);
  await order.check();
  expect((await db.rpc("transition_order", { p_order_id: order.id, p_to: "cancelled" })).error).toBeNull();
  expect((await order.view()).refund.state).toBe("coming");
  await runCheck(request);
  await expect.poll(async () => (await order.view()).refund.state).toBe("sent");
  expect(await refundsAtRazorpay(paymentId)).toMatchObject([{ amount: 600 }]);
});

test("paying online needs an account and the shop's computer, but cash does not", async ({ request }) => {
  const offline = await onlineShop(`test-online-off-${test.info().parallelIndex}`, { seenMinutesAgo: 10 });
  const order = await upload(request, offline.slug);
  const refused = await order.place("online");
  expect(refused.status()).toBe(422);
  expect((await refused.json()).message).toContain("offline");
  expect(await (await order.place("cash")).json()).toEqual({ placed: true });

  const { data } = await request.get(`/api/shops/${offline.slug}/status`).then(async (answer) => ({ data: await answer.json() }));
  expect(data.onlinePay.problem).toContain("offline");
});

test("only our own schedule can run the check", async ({ request }) => {
  for (const authorization of ["", "Bearer ", "Bearer wrong", process.env.CRON_SECRET!]) {
    expect((await request.post("/api/cron/payments", { headers: { authorization } })).status()).toBe(401);
  }
});

// In the browser ------------------------------------------------------------------------------

/** Instead of Razorpay's own script. The test decides whether the customer pays or closes the window. */
async function fakeWindow(page: Page) {
  const body = `window.Razorpay = class { constructor(options) { this.options = options; }
    open() { window.checkout = { options: this.options, address: location.href }; } };`;
  await page.route("https://checkout.razorpay.com/v1/checkout.js", (route) => route.fulfill({ contentType: "text/javascript", body }));
}
type Checkout = { options: { order_id: string; amount: number; handler: () => void; modal: { ondismiss: () => void } }; address: string };
const opened = async (page: Page) => {
  await page.waitForFunction(() => "checkout" in window, null, { timeout: 30_000 });
  return page.evaluate(() => {
    const { options, address } = (window as unknown as { checkout: Checkout }).checkout;
    return { razorpayOrder: options.order_id, amount: options.amount, address };
  });
};
const end = (page: Page, how: "handler" | "dismiss") =>
  page.evaluate((way) => {
    const { options } = (window as unknown as { checkout: Checkout }).checkout;
    delete (window as unknown as { checkout?: Checkout }).checkout;
    if (way === "handler") options.handler();
    else options.modal.ondismiss();
  }, how);
async function payOnline(page: Page) {
  await fakeWindow(page);
  await page.goto(`/s/${shop.slug}`);
  page.on("response", async (response) => {
    if (response.url().endsWith("/api/uploads") && response.status() === 201) folders.push((await response.json()).path.split("/")[0]);
  });
  await page.locator("input[type=file]").setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: PDF });
  await page.getByRole("button", { name: "Pay online" }).click({ timeout: 20_000 });
  return opened(page);
}

test("a customer pays online and sees the pickup code", async ({ page }) => {
  const { razorpayOrder, amount, address } = await payOnline(page);
  expect(amount).toBe(600);
  expect(address).not.toContain("#"); // Razorpay's script never sees the private link.
  await payAtRazorpay(razorpayOrder, 600);
  await end(page, "handler");
  await expect(page.getByRole("heading", { name: "Tell the counter you are here" })).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole("region", { name: "Pickup code" })).toBeVisible();
  await expect(page.getByText("Paid", { exact: true })).toBeVisible();
});

test("a customer who closed the payment window can pay later, even after a reload", async ({ page }) => {
  await payOnline(page);
  await end(page, "dismiss");
  await expect(page.getByRole("heading", { name: "Pay ₹6 to start printing" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("region", { name: "Pickup code" })).toBeHidden(); // Nothing to collect yet.
  await page.getByRole("button", { name: "Pay now" }).click();
  const { razorpayOrder, address } = await opened(page);
  expect(address).not.toContain("#");
  await page.reload(); // The customer reloads in the middle of paying.
  await expect(page.getByRole("button", { name: "Pay now" })).toBeVisible({ timeout: 15_000 });
  await payAtRazorpay(razorpayOrder, 600);
  await expect(page.getByRole("heading", { name: "Tell the counter you are here" })).toBeVisible({ timeout: 30_000 });
});

test("a customer whose payment came too late sees the money go back, without reloading", async ({ page, request }) => {
  const { razorpayOrder } = await payOnline(page);
  await end(page, "dismiss");
  await expect(page.getByRole("button", { name: "Pay now" })).toBeVisible({ timeout: 15_000 });
  const { data } = await db.from("payments").select("order_id").eq("provider_order_id", razorpayOrder).single();
  await expire(data!.order_id);
  await expect(page.getByRole("heading", { name: "This order timed out" })).toBeVisible({ timeout: 15_000 });
  await webhook(request, razorpayOrder, await payAtRazorpay(razorpayOrder, 600));
  await expect(page.getByRole("heading", { name: "₹6 was sent back to you" })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole("heading", { name: "Your payment came too late" })).toBeVisible();
  await expect(page.getByText(/^rfnd_/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 780 });
  await page.screenshot({ path: test.info().outputPath("refund.png"), fullPage: true });
});

test("if the payment window does not load, the customer can try again", async ({ page }) => {
  await page.route("https://checkout.razorpay.com/v1/checkout.js", (route) => route.abort());
  await page.goto(`/s/${shop.slug}`);
  await page.locator("input[type=file]").setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: PDF });
  await page.getByRole("button", { name: "Pay online" }).click({ timeout: 20_000 });
  await page.getByRole("button", { name: "Pay now" }).click({ timeout: 30_000 });
  await expect(page.getByText("The payment window did not open.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay now" })).toBeEnabled();
});
