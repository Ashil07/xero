import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { db } from "./local";

// The queue on the dashboard: read only in step P3.
test.describe.configure({ mode: "serial" });

let orderNumber: number;
let orderId: string;

async function signIn(page: Page, email: string) {
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("sample-shop-only");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/shop");
}

test.beforeAll(async () => {
  const printed = execFileSync(process.execPath, ["scripts/fake-order.ts", "--online", "--pages", "1"], {
    cwd: path.join(__dirname, "..", "..", ".."),
    encoding: "utf8",
  });
  orderNumber = Number(/#(\d+)/.exec(printed)![1]);
  orderId = (await db.from("orders").select("id").eq("order_number", orderNumber).single()).data!.id;
});

test.afterAll(async () => {
  await db.rpc("transition_order", { p_order_id: orderId, p_to: "cancelled", p_reason: "test finished" });
});

test("owner and staff see a paid order in the queue with its pickup code", async ({ browser }) => {
  const { data: order } = await db.from("orders").select("pickup_code").eq("id", orderId).single();
  for (const email of ["owner@sample.test", "staff@sample.test"]) {
    // A separate browser for each login. Never "Sign out" here: it ends that login's sessions everywhere,
    // which would sign out other tests running at the same time.
    const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
    const page = await context.newPage();
    await signIn(page, email);
    const row = page.getByRole("list", { name: /^(Printing|Ready for pickup)$/ }).getByRole("listitem", { name: `Order ${orderNumber}` });
    await expect(row).toContainText(order!.pickup_code);
    await context.close();
  }
});

test("the queue updates without reloading", async ({ page }) => {
  await signIn(page, "owner@sample.test");
  await expect(page.getByRole("listitem", { name: `Order ${orderNumber}`, exact: true })).toBeVisible();
  const cancelled = await db.rpc("transition_order", { p_order_id: orderId, p_to: "cancelled", p_reason: "test" });
  expect(cancelled.error).toBeNull();
  await expect(page.getByRole("listitem", { name: `Order ${orderNumber}`, exact: true })).toHaveCount(0, { timeout: 20_000 });
});
