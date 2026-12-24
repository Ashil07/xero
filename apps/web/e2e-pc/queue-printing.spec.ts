import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { db } from "../e2e/local";
import { fakeOrders, pairAndStart, SAMPLE_PC, signInOwner, switchPrinter, type PairedPc } from "./helpers";

// Step P3, "Done when": ten fake orders print once each, in order.
// The real print program, the real local database and the real Windows print queue, on "Test Shop Printer",
// which sends the pages to NUL, so no paper is used. Windows only. Runs alone: see playwright.pc.config.ts.
test.skip(process.platform !== "win32", "The print program runs only on Windows.");
test.describe.configure({ mode: "serial" });

let pc: PairedPc | undefined;
test.afterAll(async () => pc?.close());

test("ten fake orders print once each, in order, on Test Shop Printer", async ({ page }) => {
  test.setTimeout(300_000);
  await signInOwner(page);
  pc = await pairAndStart(page, `Queue PC ${Date.now()}`);

  // The owner switches on Test Shop Printer for black and white.
  await switchPrinter(page, pc.printerId, true);

  // The sample PC is a pretend one. Mark it offline, so new jobs go to the printer on this PC.
  await db.from("devices").update({ last_seen_at: null }).eq("id", SAMPLE_PC);

  const orderNumbers = fakeOrders(10);
  expect(orderNumbers).toHaveLength(10);
  const { data: orders } = await db.from("orders").select("id, order_number").in("order_number", orderNumbers).order("order_number");
  const ids = orders!.map((order) => order.id);
  const { data: placed } = await db.from("print_jobs").select("printer_id").in("order_id", ids);
  expect(placed!.every((job) => job.printer_id === pc!.printerId), "every job should be meant for this PC's printer").toBe(true);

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
  await expect.poll(async () => readdir(path.join(pc!.dataDir, "jobs"))).toEqual([]);
  expect(JSON.parse(await readFile(path.join(pc.dataDir, "print-log.json"), "utf8"))).toEqual({ printing: null, results: [] });
  await expect(pc.window.getByText(`Last: order #${orderNumbers.at(-1)} printed.`)).toBeVisible();
});
