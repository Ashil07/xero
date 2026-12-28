import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { db } from "./local";

// The real print program, in its real window, paired through the dashboard. Prints nothing.
// Windows only, because the program reads Windows' printers.
test.skip(process.platform !== "win32", "The print program runs only on Windows.");
test.describe.configure({ mode: "serial" });

const AGENT_DIR = path.join(__dirname, "..", "..", "print-agent");
const ELECTRON = createRequire(path.join(AGENT_DIR, "package.json"))("electron") as string;
const PASSWORD = "sample-shop-only";
const name = `Agent PC ${Date.now()}`;
let dataDir: string;

async function signInOwner(page: Page) {
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill("owner@sample.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname === "/shop");
}

function launch(realPrinters = ""): Promise<ElectronApplication> {
  return electron.launch({
    executablePath: ELECTRON,
    args: [AGENT_DIR],
    cwd: AGENT_DIR,
    env: {
      ...process.env,
      PRINT_AGENT_SITE_URL: "http://localhost:3100",
      PRINT_AGENT_DATA_DIR: dataDir,
      PRINT_AGENT_TEST_PRINTERS: "Test Shop Printer=colour",
      // Always set here, so a real printer allowed in the shell that runs the tests is never used by them.
      PRINT_AGENT_REAL_PRINTERS: realPrinters,
    },
  });
}

test.beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "print-agent-e2e-"));
});
test.afterAll(async () => {
  const { data } = await db.from("devices").select("user_id").eq("name", name);
  for (const row of data ?? []) if (row.user_id) await db.auth.admin.deleteUser(row.user_id);
  await db.from("devices").delete().eq("name", name);
  await rm(dataDir, { recursive: true, force: true });
});

test("the print program pairs with a code, lists every printer and sends a sign of life", async ({ page }) => {
  await signInOwner(page);
  await page.goto("/shop/pc");
  await page.getByLabel("Name for the PC").fill(name);
  await page.getByRole("button", { name: "Make a pairing code" }).click();
  const code = (await page.getByLabel("Pairing code").textContent())!;

  const app = await launch();
  try {
    const window = await app.firstWindow();
    await expect(window.getByRole("heading", { name: "Pair this PC with the shop" })).toBeVisible();

    // The window has no Node.js and cannot reach the saved login.
    expect(await window.evaluate(() => [typeof (window as unknown as { require?: unknown }).require, typeof (globalThis as { process?: unknown }).process])).toEqual([
      "undefined",
      "undefined",
    ]);
    expect(await window.evaluate(() => Object.keys((window as unknown as { printAgent: object }).printAgent).sort())).toEqual(["getStatus", "onStatus", "pair"]);

    await window.getByLabel("Pairing code").fill(code.toLowerCase());
    await window.getByRole("button", { name: "Pair this PC" }).click();
    await expect(window.getByRole("status", { name: "Sign of life" })).toContainText("Online", { timeout: 30_000 });
    await expect(window.getByText(`${name} at Sample shop`, { exact: false })).toBeVisible();

    // Every printer Windows has, and why one cannot be used.
    const printers = window.locator("#printers");
    await expect(printers).toContainText("Microsoft Print to PDF", { timeout: 60_000 });
    await expect(printers.locator("li", { hasText: "Microsoft Print to PDF" })).toContainText("does not print on paper");
    await expect(printers.locator("li", { hasText: "Fax" })).toContainText("this is a fax");
    await expect(printers.locator("li", { hasText: "Test Shop Printer" })).toContainText("Test only");
    // The suggestion appears only when exactly one printer could ever print orders. Which printers this PC has
    // depends on the laptop (a real printer may be installed), so count them from the list the window shows.
    const lasting = /does not print on paper|this is a fax|no A4 paper/;
    const texts = await printers.locator("li").allInnerTexts();
    const couldPrint = texts.filter((text) => !lasting.test(text)).map((text) => text.split("\n")[0]!.replace(/Test only$/, "").trim());
    if (couldPrint.length === 1) {
      await expect(window.locator("#suggestion")).toContainText(`${couldPrint[0]} is the only printer that can print orders`);
    } else {
      expect(couldPrint).toContain("Test Shop Printer");
      await expect(window.locator("#suggestion")).toBeHidden();
    }

    // The page shows nothing secret.
    const text = await window.locator("body").innerText();
    expect(text).not.toMatch(/devices\.invalid|sb_publishable|sb_secret|password/i);

    // The dashboard sees the same.
    await page.reload();
    const section = page.getByRole("region", { name });
    await expect(section.getByRole("status")).toHaveText("Online");
    await expect(section.getByRole("listitem", { name: "Test Shop Printer" })).toContainText("Test only");
    await expect(section.getByRole("listitem", { name: "Fax" })).toContainText("this is a fax");
  } finally {
    await app.close();
  }
});

test("after the owner removes the PC, the program forgets its login and asks for a new code", async ({ page }) => {
  await signInOwner(page);
  await page.goto("/shop/pc");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("region", { name }).getByRole("button", { name: "Remove PC" }).click();
  // The database is the proof. The page then refreshes, which can be slow while many tests run at once.
  await expect.poll(async () => (await db.from("devices").select("revoked_at").eq("name", name).single()).data?.revoked_at).toBeTruthy();
  await expect(page.getByRole("region", { name })).toHaveCount(0, { timeout: 20_000 });

  const app = await launch();
  try {
    const window = await app.firstWindow();
    await expect(window.getByRole("alert")).toContainText("removed this PC", { timeout: 30_000 });
    await expect(window.getByRole("heading", { name: "Pair this PC with the shop" })).toBeVisible();
  } finally {
    await app.close();
  }
});

test("the window says which real printers the real-printer switch allows", async () => {
  // A name Windows does not have, so nothing real can ever print in this test.
  const app = await launch("No Such Printer 0000");
  try {
    const window = await app.firstWindow();
    await expect(window.locator("#real-switch")).toHaveText("Real printers allowed: No Such Printer 0000. Orders for them print on paper.");
  } finally {
    await app.close();
  }
  // Without the switch, the line is not shown.
  const plain = await launch();
  try {
    const window = await plain.firstWindow();
    await expect(window.getByRole("heading", { name: "Pair this PC with the shop" })).toBeVisible();
    await expect(window.locator("#real-switch")).toBeHidden();
  } finally {
    await plain.close();
  }
});
