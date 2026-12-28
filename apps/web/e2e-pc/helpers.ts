import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron as electron, expect, type ElectronApplication, type Page } from "@playwright/test";
import { db } from "../e2e/local";

// Shared steps for the tests that print for real on "Test Shop Printer".

export const REPO = path.join(__dirname, "..", "..", "..");
const AGENT_DIR = path.join(REPO, "apps", "print-agent");
const ELECTRON = createRequire(path.join(AGENT_DIR, "package.json"))("electron") as string;
export const SAMPLE_PC = "5a000000-0000-4000-8000-000000000002";

export async function signInOwner(page: Page) {
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill("owner@sample.test");
  await page.getByLabel("Password").fill("sample-shop-only");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/shop");
}

/** Runs the fake order script, as a person would. Online orders are paid; cash ones wait for approval. Returns the order numbers. */
export function fakeOrders(count: number, { cash = false, pages = 1 } = {}): number[] {
  const args = ["scripts/fake-order.ts", ...(cash ? [] : ["--online"]), "--count", String(count), "--pages", String(pages)];
  const printed = execFileSync(process.execPath, args, {
    cwd: REPO,
    encoding: "utf8",
  });
  return [...printed.matchAll(/#(\d+)/g)].map((match) => Number(match[1]));
}

export type PairedPc = {
  app: ElectronApplication;
  window: Page;
  dataDir: string;
  deviceId: string;
  printerId: string;
  /** Ends the program at once, like a crash or a power cut: nothing gets the chance to save or report. */
  kill: () => Promise<void>;
  /** Starts the program again, with the same saved login and print log. */
  restart: () => Promise<void>;
  close: () => Promise<void>;
};

function launch(dataDir: string, testPrinters: string): Promise<ElectronApplication> {
  return electron.launch({
    executablePath: ELECTRON,
    args: [AGENT_DIR],
    cwd: AGENT_DIR,
    env: { ...process.env, PRINT_AGENT_SITE_URL: "http://localhost:3100", PRINT_AGENT_DATA_DIR: dataDir, PRINT_AGENT_TEST_PRINTERS: testPrinters,
      // Always empty here, so a real printer allowed in the shell that runs the tests is never used by them.
      PRINT_AGENT_REAL_PRINTERS: "",
    },
  });
}

/** Pairs a new PC through the dashboard and starts the real print program with Test Shop Printer. */
/** `testPrinters` is the test switch, such as "Test Shop Printer=colour". */
export async function pairAndStart(page: Page, name: string, testPrinters = "Test Shop Printer"): Promise<PairedPc> {
  // A paused Test Shop Printer keeps jobs in its Windows queue for ever, so say so at once.
  const status = execFileSync("powershell.exe", ["-NoProfile", "-Command", "(Get-CimInstance Win32_Printer -Filter \"Name='Test Shop Printer'\").ExtendedPrinterStatus"], {
    encoding: "utf8",
  }).trim();
  if (status === "8") throw new Error("Test Shop Printer is paused in Windows. Resume it in Printers & scanners, then run the test again.");
  await page.goto("/shop/pc");
  await page.getByLabel("Name for the PC").fill(name);
  await page.getByRole("button", { name: "Make a pairing code" }).click();
  const code = (await page.getByLabel("Pairing code").textContent())!;

  const dataDir = await mkdtemp(path.join(tmpdir(), "print-agent-pc-"));
  const app = await launch(dataDir, testPrinters);
  const window = await app.firstWindow();
  await window.getByLabel("Pairing code").fill(code);
  await window.getByRole("button", { name: "Pair this PC" }).click();
  await expect(window.getByRole("status", { name: "Sign of life" })).toContainText("Online", { timeout: 30_000 });
  await expect(window.locator("#printers")).toContainText("Test Shop Printer", { timeout: 60_000 });

  const { data: device } = await db.from("devices").select("id").eq("name", name).single();
  let printerId = "";
  await expect
    .poll(async () => {
      const { data } = await db.from("printers").select("id").eq("device_id", device!.id).eq("windows_name", "Test Shop Printer").maybeSingle();
      printerId = data?.id ?? "";
      return printerId;
    })
    .toBeTruthy();

  const pc: PairedPc = {
    app,
    window,
    dataDir,
    deviceId: device!.id,
    printerId,
    kill: async () => {
      // The whole program, with its helper processes, as a crash or a power cut would.
      const exited = new Promise((resolve) => pc.app.process().once("exit", resolve));
      execFileSync("taskkill", ["/PID", String(pc.app.process().pid), "/T", "/F"], { stdio: "ignore" });
      await exited;
    },
    restart: async () => {
      pc.app = await launch(dataDir, testPrinters);
      pc.window = await pc.app.firstWindow();
    },
    close: async () => {
      await pc.app.close().catch(() => undefined);
      const { data } = await db.from("devices").select("user_id").eq("id", device!.id).single();
      if (data?.user_id) await db.auth.admin.deleteUser(data.user_id);
      await db.from("devices").delete().eq("id", device!.id);
      await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
  return pc;
}

/** The owner switches a printer on or off through the dashboard's save. */
export async function switchPrinter(page: Page, printerId: string, enabled: boolean, colour = false) {
  const answer = await page.request.post(`/api/my-shop/printers/${printerId}`, { data: { enabled, bw: true, colour, doubleSided: false } });
  expect(answer.status()).toBe(200);
}
