import { readdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { db, files } from "../e2e/local";
import { fakeOrders, pairAndStart, SAMPLE_PC, signInOwner, switchPrinter, type PairedPc } from "./helpers";

// Step P6, "Done when": collected orders have no files left on the server or the PC.
// The real print program on Test Shop Printer, which sends the pages to NUL. Windows only. Runs alone.
test.skip(process.platform !== "win32", "The print program runs only on Windows.");
test.describe.configure({ mode: "serial" });

let pc: PairedPc | undefined;
test.afterAll(async () => pc?.close());

test("a collected order has no files left on the server or the PC", async ({ page }) => {
  test.setTimeout(300_000);
  await signInOwner(page);
  pc = await pairAndStart(page, `Pickup PC ${Date.now()}`);
  await switchPrinter(page, pc.printerId, true);
  await db.from("devices").update({ last_seen_at: null }).eq("id", SAMPLE_PC);

  const [number] = fakeOrders(1, { pages: 2 });
  const { data: order } = await db.from("orders").select("id, pickup_code").eq("order_number", number!).single();
  const id = order!.id as string;
  await expect.poll(async () => (await db.from("orders").select("stage").eq("id", id).single()).data!.stage, { timeout: 120_000, intervals: [1000] }).toBe("printed");
  expect((await files.list(id)).data!.length).toBeGreaterThan(0);
  // The PC deleted its copy as soon as the job printed.
  await expect.poll(async () => (await readdir(path.join(pc!.dataDir, "jobs"))).filter((name) => name.includes(`order-${number}-`))).toEqual([]);

  // The customer shows the code at the counter.
  await page.goto("/shop");
  const pickup = page.getByRole("region", { name: "Pickup" });
  await pickup.getByLabel("Pickup code").fill(order!.pickup_code);
  await pickup.getByRole("button", { name: "Find" }).click();
  await expect(pickup.getByRole("region", { name: `Order ${number}` })).toContainText("Ready. Hand over the papers");
  await pickup.getByRole("button", { name: "Collected" }).click();
  await expect(pickup.getByRole("status")).toHaveText(`Order #${number} collected. Its files are deleted.`);

  expect((await db.from("orders").select("stage").eq("id", id).single()).data!.stage).toBe("collected");
  // Nothing left on the server: the folder is empty and every file row is marked deleted.
  expect((await files.list(id)).data).toEqual([]);
  const { data: rows } = await db.from("order_files").select("deleted_at").eq("order_id", id);
  expect(rows!.every((row) => row.deleted_at !== null)).toBe(true);
  // Nothing left on the PC.
  expect((await readdir(path.join(pc.dataDir, "jobs"))).filter((name) => name.includes(`order-${number}-`))).toEqual([]);
  await switchPrinter(page, pc.printerId, false);
});
