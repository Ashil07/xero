import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { db } from "../e2e/local";

// Step P3, "Done when": ten fake orders print once each, in order.
// The real print program, the real local database and the real Windows print queue, on "Test Shop Printer",
// which sends the pages to NUL, so no paper is used. Windows only. Runs alone: see playwright.pc.config.ts.
test.skip(process.platform !== "win32", "The print program runs only on Windows.");
test.describe.configure({ mode: "serial" });

const REPO = path.join(__dirname, "..", "..", "..");
const AGENT_DIR = path.join(REPO, "apps", "print-agent");
const ELECTRON = createRequire(path.join(AGENT_DIR, "package.json"))("electron") as string;
const SAMPLE_PC = "5a000000-0000-4000-8000-000000000002";
const name = `Queue PC ${Date.now()}`;
let dataDir: string;
let app: ElectronApplication | undefined;

async function signInOwner(page: Page) {
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill("owner@sample.test");
  await page.getByLabel("Password").fill("sample-shop-only");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/shop");
}

/** Runs the fake order script, as a person would. Returns the order numbers it printed. */
function fakeOrders(count: number): number[] {
  const printed = execFileSync(process.execPath, ["scripts/fake-order.ts", "--online", "--count", String(count), "--pages", "1"], {
    cwd: REPO,
    encoding: "utf8",
  });
  return [...printed.matchAll(/#(\d+)/g)].map((match) => Number(match[1]));
}

test.beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "print-agent-queue-"));
});
test.afterAll(async () => {
  await app?.close();
  const { data } = await db.from("devices").select("user_id").eq("name", name);
  for (const row of data ?? []) if (row.user_id) await db.auth.admin.deleteUser(row.user_id);
  await db.from("devices").delete().eq("name", name);
  await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test("ten fake orders print once each, in order, on Test Shop Printer", async ({ page }) => {
  test.setTimeout(300_000);
  await signInOwner(page);
  await page.goto("/shop/pc");
  await page.getByLabel("Name for the PC").fill(name);
  await page.getByRole("button", { name: "Make a pairing code" }).click();
  const code = (await page.getByLabel("Pairing code").textContent())!;

  app = await electron.launch({
    executablePath: ELECTRON,
    args: [AGENT_DIR],
    cwd: AGENT_DIR,
    env: { ...process.env, PRINT_AGENT_SITE_URL: "http://localhost:3100", PRINT_AGENT_DATA_DIR: dataDir, PRINT_AGENT_TEST_PRINTERS: "Test Shop Printer" },
  });
  const window = await app.firstWindow();
  await window.getByLabel("Pairing code").fill(code);
  await window.getByRole("button", { name: "Pair this PC" }).click();
  await expect(window.getByRole("status", { name: "Sign of life" })).toContainText("Online", { timeout: 30_000 });
  await expect(window.locator("#printers")).toContainText("Test Shop Printer", { timeout: 60_000 });

  // The owner switches on Test Shop Printer for black and white.
  const { data: device } = await db.from("devices").select("id").eq("name", name).single();
  let printerId: string | undefined;
  await expect
    .poll(async () => {
      const { data } = await db.from("printers").select("id").eq("device_id", device!.id).eq("windows_name", "Test Shop Printer").maybeSingle();
      printerId = data?.id;
      return printerId;
    })
    .toBeTruthy();
  const switchedOn = await page.request.post(`/api/my-shop/printers/${printerId}`, { data: { enabled: true, bw: true, colour: false, doubleSided: false } });
  expect(switchedOn.status()).toBe(200);

  // The sample PC is a pretend one. Mark it offline, so new jobs go to the printer on this PC.
  await db.from("devices").update({ last_seen_at: null }).eq("id", SAMPLE_PC);

  const orderNumbers = fakeOrders(10);
  expect(orderNumbers).toHaveLength(10);
  const { data: orders } = await db.from("orders").select("id, order_number").in("order_number", orderNumbers).order("order_number");
  const ids = orders!.map((order) => order.id);
  const { data: placed } = await db.from("print_jobs").select("printer_id").in("order_id", ids);
  expect(placed!.every((job) => job.printer_id === printerId), "every job should be meant for this PC's printer").toBe(true);

  // Wait until all ten have printed.
  await expect
    .poll(async () => (await db.from("orders").select("stage").in("id", ids)).data!.filter((order) => order.stage === "printed").length, {
      timeout: 240_000,
      intervals: [1000],
    })
    .toBe(10);

  // Once each: one job per order, sent to Windows once.
  const { data: jobs } = await db.from("print_jobs").select("order_id, stage, attempts, started_at, finished_at").in("order_id", ids);
  expect(jobs).toHaveLength(10);
  expect(jobs!.every((job) => job.stage === "printed" && job.attempts === 1)).toBe(true);
  const { data: events } = await db.from("order_events").select("order_id, new_stage").in("order_id", ids).eq("new_stage", "printing");
  expect(events).toHaveLength(10);

  // In order: each started only after the one before had finished, in the order they were queued.
  const byOrder = new Map(jobs!.map((job) => [job.order_id, job]));
  const sorted = ids.map((id) => byOrder.get(id)!);
  for (let i = 1; i < sorted.length; i++) {
    expect(Date.parse(sorted[i]!.started_at)).toBeGreaterThanOrEqual(Date.parse(sorted[i - 1]!.finished_at));
  }

  // The PC kept no copies, and has no results waiting to be sent.
  await expect.poll(async () => readdir(path.join(dataDir, "jobs"))).toEqual([]);
  expect(JSON.parse(await readFile(path.join(dataDir, "print-log.json"), "utf8"))).toEqual({ printing: null, results: [] });
  await expect(window.getByText(`Last: order #${orderNumbers.at(-1)} printed.`)).toBeVisible();
});
