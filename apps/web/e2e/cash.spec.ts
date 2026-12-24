import { expect, test, type Page } from "@playwright/test";
import { cornersPdf } from "../lib/testing/pdfs";
import { db, files, loginAs, printNext, SHOP } from "./local";

const total = (page: Page) => page.getByRole("region", { name: "Total" });
const payCash = (page: Page) => total(page).getByRole("button", { name: "Pay cash at the counter" });
const heading = (page: Page, name: string) => page.getByRole("heading", { name });
let orderId = "";

test.beforeEach(async ({ page }) => {
  orderId = "";
  page.on("response", async (response) => {
    if (response.url().endsWith("/api/uploads") && response.status() === 201) orderId = (await response.json()).path.split("/")[0];
  });
  await page.goto(`/s/${SHOP}`);
  const buffer = await cornersPdf([{}, {}]);
  await page.locator("input[type=file]").setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer });
  await expect(total(page).getByText("₹4", { exact: true })).toBeVisible();
});
test.afterEach(async () => {
  const { data } = await files.list(orderId);
  if (data?.length) await files.remove(data.map((file) => `${orderId}/${file.name}`));
});
const order = async () => (await db.from("orders").select("stage, pickup_code, total_paise, status_token").eq("id", orderId).single()).data!;
const move = async (to: string) => expect((await db.rpc("transition_order", { p_order_id: orderId, p_to: to })).error).toBeNull();

test("a cash order prints after the shop approves it, and the customer follows it", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await expect(total(page).getByText("after you pay").or(total(page).getByText("not ready right now"))).toBeVisible();
  await payCash(page).click();
  await expect(heading(page, "Pay ₹4 at the counter")).toBeVisible({ timeout: 20_000 });
  const placed = await order();
  expect(placed).toMatchObject({ stage: "awaiting_approval", total_paise: 400 });
  await expect(page.getByRole("region", { name: "Pickup code" })).toContainText(placed.pickup_code);
  await expect(page.getByText("Pay within 15 minutes")).toBeVisible();
  // The private link must never be in an address that a server sees.
  expect(asked.filter((url) => url.includes("/api/orders/status")).length).toBeGreaterThan(0);
  expect(asked.filter((url) => new URL(url).href.split("#")[0]!.includes(placed.status_token))).toEqual([]);

  // Closing the page loses nothing, and the next order starts empty.
  await page.goto(`/s/${SHOP}`);
  await expect(total(page)).toBeHidden();
  await page.getByRole("link", { name: "Your order from" }).click();
  await expect(heading(page, "Pay ₹4 at the counter")).toBeVisible();

  const [staff, pc] = await Promise.all([loginAs("staff"), loginAs("pc")]);
  expect((await staff.rpc("transition_order", { p_order_id: orderId, p_to: "queued" })).error).toBeNull();
  await expect(async () => {
    await printNext(pc);
    expect((await order()).stage).toBe("printed");
  }).toPass({ timeout: 30_000 });
  await expect(heading(page, "Ready to collect")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Paid", { exact: true })).toBeVisible();
});

test("without internet the order waits, and is placed once when it returns", async ({ page, context }) => {
  await context.setOffline(true);
  await payCash(page).click();
  await expect(total(page).getByText("Waiting for internet…")).toBeVisible();
  await context.setOffline(false);
  await expect(heading(page, "Pay ₹4 at the counter")).toBeVisible({ timeout: 30_000 });
  await context.setOffline(true);
  await expect(page.getByText("No connection.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("region", { name: "Pickup code" })).toContainText((await order()).pickup_code);
});

test("if the answer is lost, asking again finds the placed order", async ({ page }) => {
  let lost = 0;
  await page.route("**/api/orders/cash", async (route) => {
    if (lost++ > 0) return route.continue();
    await route.fetch(); // The server places the order, but the phone never hears it.
    await route.abort();
  });
  await payCash(page).click();
  await expect(heading(page, "Pay ₹4 at the counter")).toBeVisible({ timeout: 30_000 });
  expect(lost).toBe(2);
});

test("a price that changed is shown first, and nothing is ordered", async ({ page }) => {
  await page.route("**/api/orders/cash", async (route) => {
    await route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), totalPaise: 1 }) });
  });
  await payCash(page).click();
  await expect(total(page).getByText("The price changed.")).toBeVisible();
  expect((await order()).stage).toBe("uploaded");
});

test("an order that the shop cancels tells the customer what to do", async ({ page }) => {
  await payCash(page).click();
  await expect(heading(page, "Pay ₹4 at the counter")).toBeVisible({ timeout: 20_000 });
  await move("cancelled");
  await expect(heading(page, "The shop cancelled this order")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("You have not paid anything.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Pickup code" })).toBeHidden();
  await page.getByRole("link", { name: "Order again" }).click();
  await expect(page.getByRole("link", { name: "Your order from" })).toBeHidden();
});
