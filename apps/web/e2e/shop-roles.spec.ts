import { expect, test, type Page } from "@playwright/test";
import { db, SHOP } from "./local";

// Who can open and save the owner-only shop pages. Uses the sample shop's logins from scripts/local.ts.
// One test changes a rate, so these run one after another, not side by side.
test.describe.configure({ mode: "serial" });

const PASSWORD = "sample-shop-only";
const LOGINS = { owner: "owner@sample.test", staff: "staff@sample.test", pc: "pc@sample.test" } as const;

const HACKED_SETTINGS = {
  name: "Hacked",
  openingHours: {},
  onlineApproval: true,
  cashEnabled: false,
  cashPaused: true,
  mixedFileMode: "split",
};
const CHEAP_RATES = {
  bw: { single: "0.01", double: "0.01" },
  colour: { single: "0.01", double: "0.01" },
  bw_in_mixed: { single: "0.01", double: "0.01" },
};

async function signIn(page: Page, who: keyof typeof LOGINS) {
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill(LOGINS[who]);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname === "/shop" || url.searchParams.has("refused"));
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

async function savedRates() {
  const { data: shop } = await db.from("shops").select("id").eq("slug", SHOP).single();
  const { data, error } = await db.from("rates").select("kind, sides, price_paise").eq("shop_id", shop!.id).order("kind").order("sides");
  if (error) throw new Error(error.message);
  return data;
}

test("staff cannot open owner-only settings", async ({ page }) => {
  await signIn(page, "staff");
  await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Rates" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Online payments" })).toHaveCount(0);

  for (const path of ["/shop/settings", "/shop/rates", "/shop/payments"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/shop?refused=owner-only");
    await expect(page.getByText("Only the shop owner can change this.")).toBeVisible();
  }
});

test("staff are refused when they send a save directly, and nothing changes", async ({ page }) => {
  const shopBefore = await savedShop();
  const ratesBefore = await savedRates();
  await signIn(page, "staff");

  // page.request sends the staff login cookie, just as the page would.
  const settings = await page.request.post("/api/my-shop/settings", { data: HACKED_SETTINGS });
  expect(settings.status()).toBe(403);
  expect(await settings.json()).toEqual({ error: "Only the shop owner can change this." });

  const rates = await page.request.post("/api/my-shop/rates", { data: CHEAP_RATES });
  expect(rates.status()).toBe(403);

  expect(await savedShop()).toEqual(shopBefore);
  expect(await savedRates()).toEqual(ratesBefore);
});

test("signed out visitors cannot open or save shop settings", async ({ page, request }) => {
  const shopBefore = await savedShop();
  await page.goto("/shop/settings");
  await expect(page).toHaveURL("/shop/login");

  expect((await request.post("/api/my-shop/settings", { data: HACKED_SETTINGS })).status()).toBe(401);
  expect((await request.post("/api/my-shop/rates", { data: CHEAP_RATES })).status()).toBe(401);
  expect(await savedShop()).toEqual(shopBefore);
});

test("a shop PC's login cannot use the shop pages", async ({ page }) => {
  await signIn(page, "pc");
  await expect(page).toHaveURL("/shop/login?refused=not-member");
  await expect(page.getByText("This login is not part of a shop.")).toBeVisible();
  expect((await page.request.post("/api/my-shop/settings", { data: HACKED_SETTINGS })).status()).toBe(403);
});

test("a save sent from another website is refused, even with the owner's login", async ({ page }) => {
  const shopBefore = await savedShop();
  await signIn(page, "owner");
  const answer = await page.request.post("/api/my-shop/settings", { data: HACKED_SETTINGS, headers: { origin: "https://evil.example" } });
  expect(answer.status()).toBe(403);
  expect(await savedShop()).toEqual(shopBefore);
});

test("the owner can save settings and rates, and rates are stored as paise", async ({ page }) => {
  const shopBefore = await savedShop();
  const ratesBefore = await savedRates();
  await signIn(page, "owner");

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  expect(await savedShop()).toEqual(shopBefore);

  await page.getByRole("link", { name: "Rates" }).click();
  const mixed = page.getByLabel("Black and white pages in mixed files, one side, in rupees");
  await mixed.fill("1.25");
  await page.getByRole("button", { name: "Save rates" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  expect(await savedRates()).toContainEqual({ kind: "bw_in_mixed", sides: "single", price_paise: 125 });

  // A part of a paisa is refused by the form, and by the server if sent directly. Nothing is saved.
  await mixed.fill("1.255");
  expect(await mixed.evaluate((input: HTMLInputElement) => input.validity.valid)).toBe(false);
  const direct = await page.request.post("/api/my-shop/rates", { data: { ...CHEAP_RATES, bw: { single: "2.505", double: "1" } } });
  expect(direct.status()).toBe(400);
  expect((await direct.json()).error).toMatch(/in rupees/);
  expect(await savedRates()).toContainEqual({ kind: "bw_in_mixed", sides: "single", price_paise: 125 });

  // Clearing the optional rate removes it again, leaving the shop as it was.
  await mixed.fill("");
  await page.getByRole("button", { name: "Save rates" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");
  expect(await savedRates()).toEqual(ratesBefore);
});

test("the shop login does not affect the customer page", async ({ page }) => {
  const response = await page.goto(`/s/${SHOP}`);
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(`/s/${SHOP}`);
});
