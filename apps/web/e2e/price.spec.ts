import { expect, test, type Page } from "@playwright/test";
import { cornersPdf } from "../lib/testing/pdfs";
import { db, files, SHOP } from "./local";

const total = (page: Page) => page.getByRole("region", { name: "Total" });
let stored: string[] = [];

test.beforeEach(async ({ page }) => {
  stored = [];
  page.on("response", async (response) => {
    if (response.url().endsWith("/api/uploads") && response.status() === 201) stored.push((await response.json()).path);
  });
  await page.goto(`/s/${SHOP}`);
});
test.afterEach(async () => {
  for (const folder of new Set(stored.map((path) => path.split("/")[0]!))) {
    const { data } = await files.list(folder);
    if (data?.length) await files.remove(data.map((file) => `${folder}/${file.name}`));
  }
});
async function choose(page: Page, pages: number) {
  const buffer = await cornersPdf(Array(pages).fill({}));
  await page.locator("input[type=file]").setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer });
}

test("the total follows the settings and the files", async ({ page }) => {
  await choose(page, 5);
  await expect(total(page).getByText("₹10", { exact: true })).toBeVisible();
  await expect(total(page).getByText("5 black and white sides × ₹2")).toBeVisible();
  await page.getByText("Both sides", { exact: true }).click();
  await expect(total(page).getByText("₹7.50", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "One copy more" }).click();
  await expect(total(page).getByText("₹15", { exact: true })).toBeVisible();

  await page.getByLabel("Pages to print").fill("9");
  await expect(total(page).getByText("Fix the setting marked in red")).toBeVisible();
  await expect(total(page).getByText("₹")).toBeHidden(); // Never a price for something else.
  await page.getByLabel("Pages to print").fill("");
  const second = await cornersPdf([{}]);
  await page.locator("input[type=file]").setInputFiles({ name: "b.pdf", mimeType: "application/pdf", buffer: second });
  await expect(total(page).getByText("₹18", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove a.pdf" }).click();
  await expect(total(page).getByText("₹3", { exact: true })).toBeVisible();
});

test("without internet the price waits, and then comes by itself", async ({ page, context }) => {
  await choose(page, 1);
  await expect(total(page).getByText("₹2", { exact: true })).toBeVisible();
  await context.setOffline(true);
  await page.getByRole("button", { name: "One copy more" }).click();
  await expect(total(page).getByText("No internet.")).toBeVisible();
  await context.setOffline(false);
  await expect(total(page).getByText("₹4", { exact: true })).toBeVisible();
});

test("an order that timed out offers a new start instead of a price", async ({ page }) => {
  await choose(page, 1);
  await expect(total(page).getByText("₹2", { exact: true })).toBeVisible();
  const { error } = await db.rpc("transition_order", { p_order_id: stored[0]!.split("/")[0], p_to: "expired" });
  expect(error).toBeNull();
  await page.getByRole("button", { name: "One copy more" }).click();
  await expect(page.getByText("This order has timed out.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start again" })).toBeVisible();
  await expect(total(page)).toBeHidden();
});

test("a cover page can print on one side, and the rest on both sides", async ({ page }) => {
  await choose(page, 5);
  await page.getByText("Some pages on one side", { exact: true }).click();
  await expect(page.getByText("Write which pages to print on one side.")).toBeVisible();
  await page.getByLabel("Pages on one side only").fill("1");
  await expect(total(page).getByText("₹8", { exact: true })).toBeVisible();
  await expect(total(page).getByText("1 black and white side × ₹2, on one side only")).toBeVisible();
  await expect(total(page).getByText("4 black and white sides × ₹1.50")).toBeVisible();
  await expect(page.getByText("3 sheets of A4 paper")).toBeVisible();
  await expect(page.getByText("Sheet 1, front, blank back")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Sheet 2, front", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Sheet 2, back")).toBeVisible();
});

test("Continue makes the order ready, and a change means continuing again", async ({ page }) => {
  await choose(page, 2);
  await total(page).getByRole("button", { name: "Continue" }).click();
  await expect(total(page).getByText("Your order is ready.")).toBeVisible();
  const { data } = await db.from("orders").select("total_paise, stage").eq("id", stored[0]!.split("/")[0]).single();
  expect(data).toEqual({ total_paise: 400, stage: "uploaded" });
  await page.getByRole("button", { name: "One copy more" }).click();
  await expect(total(page).getByRole("button", { name: "Continue" })).toBeVisible();
});
