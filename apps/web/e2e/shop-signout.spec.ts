import { expect, test, type Browser, type Page } from "@playwright/test";

// Signing out ends the login in this browser only, not on the shop's other computers and phones.

async function signedIn(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const page = await context.newPage();
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill("staff@sample.test");
  await page.getByLabel("Password").fill("sample-shop-only");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/shop");
  return page;
}

test("signing out in one browser leaves the same login signed in on another", async ({ browser }) => {
  const counter = await signedIn(browser);
  const home = await signedIn(browser);

  await home.getByRole("button", { name: "Sign out" }).click();
  await home.waitForURL("/shop/login");
  // This browser is signed out for real: the dashboard sends it back to the login page.
  await home.goto("/shop");
  await expect(home).toHaveURL("/shop/login");

  // The counter PC's dashboard still works, even after its login is refreshed.
  await counter.reload();
  await expect(counter).toHaveURL("/shop");
  await expect(counter.getByRole("heading", { name: "Dashboard" })).toBeVisible();

  await counter.context().close();
  await home.context().close();
});
