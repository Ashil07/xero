import { expect, test } from "@playwright/test";
import { db } from "../e2e/local";
import { fakeOrders, pairAndStart, SAMPLE_PC, signInOwner, switchPrinter, type PairedPc } from "./helpers";

// Akanksha's P3 hand test: orders made while the only switched-on printers were on an offline PC
// stayed on "Waiting to print" for ever. They must move to a suitable online printer, and print once.
test.skip(process.platform !== "win32", "The print program runs only on Windows.");
test.describe.configure({ mode: "serial" });

let pc: PairedPc | undefined;
test.afterAll(async () => pc?.close());

test("orders waiting for an offline PC's printer move to the laptop's printer and print once each", async ({ page }) => {
  test.setTimeout(300_000);
  await signInOwner(page);
  pc = await pairAndStart(page, `Stuck PC ${Date.now()}`);

  // The laptop's printer is still off, and every PC with a switched-on printer is offline.
  await db.from("devices").update({ last_seen_at: null }).eq("id", SAMPLE_PC);
  const orderNumbers = fakeOrders(3);
  const { data: orders } = await db.from("orders").select("id").in("order_number", orderNumbers);
  const ids = orders!.map((order) => order.id);
  // They wait on some offline PC's printer, never on the laptop's, which is off.
  const { data: placed } = await db.from("print_jobs").select("printer_id, printers (devices (name, last_seen_at))").in("order_id", ids);
  for (const job of placed!) {
    expect(job.printer_id).not.toBe(pc.printerId);
    const device = (job.printers as unknown as { devices: { name: string; last_seen_at: string | null } }).devices;
    expect(device.last_seen_at === null || Date.parse(device.last_seen_at) < Date.now() - 3 * 60_000).toBe(true);
  }

  // The dashboard says why they wait.
  await page.goto("/shop");
  for (const number of orderNumbers) {
    await expect(page.getByRole("row", { name: `Order ${number}` })).toContainText(/is offline. No switched-on printer that can print black and white is online/);
  }

  // The owner switches on the laptop's printer: the waiting orders move to it and print.
  await switchPrinter(page, pc.printerId, true);
  await page.reload();
  await expect(page.getByRole("row", { name: `Order ${orderNumbers[0]}` })).toContainText(/is offline. It will print on Test Shop Printer instead|Printing|Printed/);
  await expect
    .poll(async () => (await db.from("orders").select("stage").in("id", ids)).data!.filter((order) => order.stage === "printed").length, {
      timeout: 180_000,
      intervals: [1000],
    })
    .toBe(3);
  const { data: jobs } = await db.from("print_jobs").select("printer_id, attempts, stage").in("order_id", ids);
  expect(jobs).toEqual(ids.map(() => ({ printer_id: pc!.printerId, attempts: 1, stage: "printed" })));

  // Switch it off again, so it takes nothing in later tests.
  await switchPrinter(page, pc.printerId, false);
});
