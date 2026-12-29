import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { db, onlineShop, ownerOf, testShopId } from "./local";

// The owner's page for Razorpay keys, with a fake Razorpay. It uses a shop of its own, so the sample shop's keys stay.
test.describe.configure({ mode: "serial" });

const SLUG = "test-payment-keys";
const shopId = testShopId(SLUG);
const GOOD = { keyId: "rzp_test_fake", keySecret: "fake-secret" };
const RENEWED = { keyId: "rzp_test_renewed", keySecret: "renewed-secret" };
const OTHER_ACCOUNT = { keyId: "rzp_test_other", keySecret: "other-secret" };
const STAFF = { email: "staff@sample.test", password: "sample-shop-only" };
let owner: { email: string; password: string };

const saved = async () =>
  (await db.from("shop_payment_accounts").select("id, key_id_encrypted, key_secret_encrypted, webhook_secret_encrypted").eq("shop_id", shopId).maybeSingle()).data;
const removeOrders = async () => {
  const { data } = await db.from("orders").select("id").eq("shop_id", shopId);
  for (const { id } of data ?? []) {
    await db.from("payments").delete().eq("order_id", id);
    await db.from("orders").delete().eq("id", id);
  }
};

async function signIn(page: Page, login = owner) {
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill(login.email);
  await page.getByLabel("Password").fill(login.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/shop");
}
const send = (page: Page, keys: object) => page.request.post("/api/my-shop/payment-keys", { data: keys });

test.beforeAll(async () => {
  await onlineShop(SLUG);
  owner = await ownerOf(SLUG);
  await removeOrders();
  await db.from("shop_payment_accounts").delete().eq("shop_id", shopId);
});
test.afterAll(removeOrders);

test("an owner adds keys once Razorpay accepts them, and never sees them again", async ({ page }) => {
  await signIn(page);
  await page.getByRole("link", { name: "Online payments" }).click();
  await expect(page.getByText("Online payments are off.")).toBeVisible();

  const save = async (keys: typeof GOOD) => {
    await page.getByLabel("Key Id").fill(keys.keyId);
    await page.getByLabel("Key Secret").fill(keys.keySecret);
    await page.getByRole("button", { name: "Check and save" }).click();
  };
  await save({ ...GOOD, keyId: "rzp_live_abc" });
  await expect(page.getByRole("status")).toContainText("Real payments are not possible yet");
  await save({ ...GOOD, keySecret: "wrong-secret" });
  await expect(page.getByRole("status")).toContainText("Razorpay does not accept these keys");
  expect(await saved()).toBeNull();

  await save(GOOD);
  await expect(page.getByRole("status")).toContainText("Saved.");
  await expect(page.getByText("Online payments are on, in test mode.")).toBeVisible();
  await expect(page.getByLabel("Key Secret")).toHaveValue("");
  await expect(page.getByText("Razorpay cannot reach it")).toBeVisible(); // This test's website is on this computer.

  await page.reload();
  const html = await page.content();
  for (const key of Object.values(GOOD)) expect(html).not.toContain(key);
  expect(JSON.stringify(await saved())).not.toMatch(/rzp_test|fake-secret/);
});

test("before the first online payment, the owner may still choose another account", async ({ page }) => {
  await signIn(page);
  expect((await send(page, OTHER_ACCOUNT)).status()).toBe(200);
  expect((await send(page, GOOD)).status()).toBe(200);
});

test("after an online payment, only keys of the same Razorpay account are taken", async ({ page }) => {
  const login = `Basic ${Buffer.from("rzp_test_fake:fake-secret").toString("base64")}`;
  const made = await fetch("http://127.0.0.1:3199/v1/orders", {
    method: "POST",
    headers: { authorization: login },
    body: JSON.stringify({ amount: 600, currency: "INR", receipt: "r", payment: { capture: "automatic", capture_options: { automatic_expiry_period: 12, manual_expiry_period: 12 } } }),
  });
  const razorpayOrder = (await made.json()).id as string;
  // An order that waits for its payment. Nobody has paid yet, but someone could be paying right now.
  const order = await db.from("orders").insert({ shop_id: shopId, payment_method: "online", settings: {}, sheet_count: 1, total_paise: 600 }).select("id").single();
  expect(order.error).toBeNull();
  const id = order.data!.id as string;
  const file = { storage_path: `${id}/x`, print_ready_path: `${id}/y`, sha256: "a".repeat(64), mime_type: "application/pdf" };
  expect((await db.from("order_files").insert({ order_id: id, ...file })).error).toBeNull();
  expect((await db.rpc("transition_order", { p_order_id: id, p_to: "awaiting_payment" })).error).toBeNull();
  expect((await db.from("payments").insert({ order_id: id, provider: "razorpay", provider_order_id: razorpayOrder, amount_paise: 600 })).error).toBeNull();

  await signIn(page);
  const before = await saved();
  const refused = await send(page, OTHER_ACCOUNT);
  expect(refused.status()).toBe(409);
  expect((await refused.json()).error).toContain("another Razorpay account");
  expect(await saved()).toEqual(before);

  // Making new keys in Razorpay also gives a new Key Id. The webhook secret stays.
  expect((await send(page, RENEWED)).status()).toBe(200);
  const after = await saved();
  expect(after!.key_id_encrypted).not.toBe(before!.key_id_encrypted);
  expect({ id: after!.id, hook: after!.webhook_secret_encrypted }).toEqual({ id: before!.id, hook: before!.webhook_secret_encrypted });
});

test("a new webhook secret works, and replaces the one before", async ({ page, request }) => {
  await signIn(page);
  const make = async () => (await (await page.request.post("/api/my-shop/payment-keys/webhook", { data: {} })).json()).secret as string;
  const [first, second] = [await make(), await make()];
  const { id } = (await saved())!;
  const hook = (secret: string) => {
    const body = JSON.stringify({ event: "something.else" });
    return request.post(`/api/webhooks/razorpay/${id}`, {
      data: Buffer.from(body),
      headers: { "content-type": "application/json", "x-razorpay-signature": createHmac("sha256", secret).update(body).digest("hex") },
    });
  };
  expect((await hook(second)).status()).toBe(200);
  expect((await hook(first)).status()).toBe(401);
});

test("staff and signed-out visitors cannot save keys or make a webhook secret", async ({ page, request }) => {
  const sampleShop = async () => (await db.from("shop_payment_accounts").select("*, shops!inner (slug)").eq("shops.slug", "sample-shop")).data;
  const before = [await saved(), await sampleShop()];
  await signIn(page, STAFF);
  for (const path of ["/api/my-shop/payment-keys", "/api/my-shop/payment-keys/webhook"]) {
    expect((await page.request.post(path, { data: GOOD })).status()).toBe(403);
    expect((await request.post(path, { data: GOOD })).status()).toBe(401);
    expect((await page.request.post(path, { data: GOOD, headers: { origin: "https://evil.example" } })).status()).toBe(403);
  }
  expect([await saved(), await sampleShop()]).toEqual(before);
});
