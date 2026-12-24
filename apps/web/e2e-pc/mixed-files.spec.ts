import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { db, SHOP } from "../e2e/local";
import { pairAndStart, REPO, SAMPLE_PC, signInOwner, switchPrinter, type PairedPc } from "./helpers";

// Step P5: mixed files in "split" mode print as two jobs, and the dashboard says to put the piles together.
// Test Shop Printer pretends to print colour. It sends the pages to NUL. Windows only. Runs alone.
test.skip(process.platform !== "win32", "The print program runs only on Windows.");
test.describe.configure({ mode: "serial" });

let pc: PairedPc | undefined;
let modeBefore: string | undefined;
test.afterAll(async () => {
  if (modeBefore) await db.from("shops").update({ mixed_file_mode: modeBefore }).eq("slug", SHOP);
  await pc?.close();
});

test("a mixed file in split mode prints its colour and black and white sheets as two jobs, once each", async ({ page }) => {
  test.setTimeout(300_000);
  modeBefore = (await db.from("shops").select("mixed_file_mode").eq("slug", SHOP).single()).data!.mixed_file_mode;
  await db.from("shops").update({ mixed_file_mode: "split" }).eq("slug", SHOP);

  await signInOwner(page);
  pc = await pairAndStart(page, `Mixed PC ${Date.now()}`, "Test Shop Printer=colour");
  await switchPrinter(page, pc.printerId, true, true);
  await db.from("devices").update({ last_seen_at: null }).eq("id", SAMPLE_PC);

  // 3 pages, page 1 in colour: sheet 1 is colour, sheets 2 and 3 black and white.
  const printed = execFileSync(process.execPath, ["scripts/fake-order.ts", "--online", "--mixed", "--pages", "3"], { cwd: REPO, encoding: "utf8" });
  const number = Number(/#(\d+)/.exec(printed)![1]);
  const { data: order } = await db.from("orders").select("id, mixed_file_mode, colour_sheets").eq("order_number", number).single();
  expect(order).toMatchObject({ mixed_file_mode: "split", colour_sheets: [1] });

  await expect
    .poll(async () => (await db.from("orders").select("stage").eq("id", order!.id).single()).data!.stage, { timeout: 120_000, intervals: [1000] })
    .toBe("printed");
  const { data: jobs } = await db.from("print_jobs").select("needs_colour, sheets, stage, attempts").eq("order_id", order!.id).order("needs_colour");
  expect(jobs).toEqual([
    { needs_colour: false, sheets: [2, 3], stage: "printed", attempts: 1 },
    { needs_colour: true, sheets: [1], stage: "printed", attempts: 1 },
  ]);

  await page.goto("/shop");
  await expect(page.getByRole("row", { name: `Order ${number}` })).toContainText("Two piles");
  await switchPrinter(page, pc.printerId, false);
});
