import { expect, test, type Page } from "@playwright/test";
import { db, SHOP } from "./local";

// The owner's settings form. Nothing here saves a change, because the upload tests need the sample shop open.

const MONDAY_ERROR =
  'Monday: the closing time must be after the opening time. If the shop stays open past midnight, tick "Closes after midnight".';

async function signInAsOwner(page: Page) {
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill("owner@sample.test");
  await page.getByLabel("Password").fill("sample-shop-only");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname === "/shop");
}

async function savedShop() {
  const { data, error } = await db
    .from("shops")
    .select("name, opening_hours, online_approval, cash_enabled, cash_paused, mixed_file_mode")
    .eq("slug", SHOP)
    .single();
  if (error) throw new Error(error.message);
  return data;
}

test("the form refuses a closing time before the opening time, naming the day", async ({ page }) => {
  const before = await savedShop();
  await signInAsOwner(page);
  await page.goto("/shop/settings");

  await page.getByLabel("Monday opens").fill("18:00");
  await page.getByLabel("Monday closes", { exact: true }).fill("09:00");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toHaveText(MONDAY_ERROR);
  expect(await savedShop()).toEqual(before);

  // Ticking the box shows what the times mean. It is not saved here.
  await page.getByLabel("Monday closes after midnight").check();
  await expect(page.getByText("(closes 09:00 the next day)")).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0);
});

test("the server refuses it too, if the form is skipped", async ({ page }) => {
  const before = await savedShop();
  await signInAsOwner(page);
  const answer = await page.request.post("/api/my-shop/settings", {
    data: {
      name: before.name,
      openingHours: { ...before.opening_hours, mon: ["18:00", "09:00"] },
      overnightDays: [],
      onlineApproval: before.online_approval,
      cashEnabled: before.cash_enabled,
      cashPaused: before.cash_paused,
      mixedFileMode: before.mixed_file_mode,
    },
  });
  expect(answer.status()).toBe(400);
  expect(await answer.json()).toEqual({ error: MONDAY_ERROR });
  expect(await savedShop()).toEqual(before);
});

test('"Saved." goes away as soon as anything changes', async ({ page }) => {
  await signInAsOwner(page);
  await page.goto("/shop/settings");
  const status = page.getByRole("status");

  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(status).toHaveText("Saved.");
  await page.getByLabel("Shop name").press("End");
  await page.getByLabel("Shop name").pressSequentially("x");
  await expect(status).toHaveCount(0);

  await page.getByLabel("Shop name").press("Backspace");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(status).toHaveText("Saved.");
  await page.getByLabel("Pause cash orders for now").click();
  await expect(status).toHaveCount(0);

  await page.getByLabel("Pause cash orders for now").click();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(status).toHaveText("Saved.");
  await page.getByLabel("Tuesday closes", { exact: true }).fill("20:00");
  await expect(status).toHaveCount(0);
});
