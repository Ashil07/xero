import { expect, test } from "@playwright/test";
import { db, files } from "../e2e/local";
import { fakeOrders, pairAndStart, SAMPLE_PC, signInOwner, switchPrinter, type PairedPc } from "./helpers";

// Step P5, "Done when": killing the program mid-print gives unsure and no reprint.
// The real print program on Test Shop Printer, which sends the pages to NUL. Windows only. Runs alone.
test.skip(process.platform !== "win32", "The print program runs only on Windows.");
test.describe.configure({ mode: "serial" });

let pc: PairedPc | undefined;
test.afterAll(async () => pc?.close());

const jobOf = async (orderId: string) =>
  (await db.from("print_jobs").select("stage, attempts").eq("order_id", orderId).single()).data as { stage: string; attempts: number };
const stageOf = async (orderId: string) => (await db.from("orders").select("stage").eq("id", orderId).single()).data!.stage as string;

/** Makes an order, waits until the program has started it, then kills the program at once. */
async function killMidPrint(pages: number): Promise<string> {
  const [number] = fakeOrders(1, { pages });
  const { data } = await db.from("orders").select("id").eq("order_number", number!).single();
  const id = data!.id as string;
  const deadline = Date.now() + 120_000;
  while ((await jobOf(id)).stage !== "printing") {
    if (Date.now() > deadline) throw new Error("The program never started the job.");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await pc!.kill();
  return id;
}

test("killing the program mid-print gives unsure, and nothing prints again by itself", async ({ page }) => {
  test.setTimeout(300_000);
  await signInOwner(page);
  pc = await pairAndStart(page, `Crash PC ${Date.now()}`);
  await switchPrinter(page, pc.printerId, true);
  await db.from("devices").update({ last_seen_at: null }).eq("id", SAMPLE_PC);

  // Many pages, so the job is still at Windows when the program is killed.
  const id = await killMidPrint(40);
  expect(await jobOf(id)).toEqual({ stage: "printing", attempts: 1 });

  // Started again, the program reports the job unsure, and never sends it again.
  await pc.restart();
  await expect.poll(() => stageOf(id), { timeout: 60_000, intervals: [500] }).toBe("unsure");
  expect(await jobOf(id)).toEqual({ stage: "unsure", attempts: 1 });
  const { data: events } = await db.from("order_events").select("new_stage, reason").eq("order_id", id).eq("new_stage", "unsure");
  expect(events).toEqual([{ new_stage: "unsure", reason: "The print program stopped while this job was printing." }]);

  // More than a minute later, through Realtime and the once-a-minute check, it is still unsure and sent once.
  await page.waitForTimeout(70_000);
  expect(await jobOf(id)).toEqual({ stage: "unsure", attempts: 1 });
  await page.goto("/shop");
  await expect(page.getByRole("row", { name: /Order \d+/ }).filter({ hasText: "Unsure: check the paper" }).first()).toBeVisible();

  // At closing time the next day the cleanup deletes the files of an unsure order (cleanup-rules.test.ts).
  // Do here what it does, then check the order stays on the dashboard but cannot be reprinted.
  const stored = (await files.list(id)).data!.map((item) => `${id}/${item.name}`);
  if (stored.length) expect((await files.remove(stored)).error).toBeNull();
  expect((await db.from("order_files").update({ deleted_at: new Date().toISOString() }).eq("order_id", id)).error).toBeNull();
  const { data: number } = await db.from("orders").select("order_number").eq("id", id).single();
  await page.reload();
  const row = page.getByRole("row", { name: `Order ${number!.order_number}` });
  await expect(row).toContainText("Unsure: check the paper");
  await expect(row).toContainText("The files were deleted at closing time the next day, so it cannot be reprinted.");
  await expect(row.getByRole("button", { name: "Reprint…" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "It came out: mark printed" })).toBeVisible();
  const reprint = await page.request.post(`/api/my-shop/orders/${id}`, { data: { action: "reprint" } });
  expect(reprint.status()).toBe(409);
  expect(await jobOf(id)).toEqual({ stage: "unsure", attempts: 1 });
});

test("removing a PC that stopped mid-print makes its job unsure", async ({ page }) => {
  test.setTimeout(300_000);
  await signInOwner(page);
  const id = await killMidPrint(40);
  expect(await jobOf(id)).toEqual({ stage: "printing", attempts: 1 });

  // The PC does not come back. The owner removes it on the dashboard.
  const { data: device } = await db.from("devices").select("name").eq("id", pc!.deviceId).single();
  await page.goto("/shop/pc");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("region", { name: device!.name }).getByRole("button", { name: "Remove PC" }).click();
  await expect.poll(() => stageOf(id), { timeout: 30_000 }).toBe("unsure");
  expect(await jobOf(id)).toEqual({ stage: "unsure", attempts: 1 });
  await switchPrinter(page, pc!.printerId, false).catch(() => undefined);
});
