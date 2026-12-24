import { expect, test } from "@playwright/test";
import { db } from "../e2e/local";
import { fakeOrders, pairAndStart, SAMPLE_PC, signInOwner, switchPrinter, type PairedPc } from "./helpers";

// Step P4, "Done when": a cash order prints only after approval. And reprinting from a page.
// The real print program on Test Shop Printer, which sends the pages to NUL. Windows only. Runs alone.
test.skip(process.platform !== "win32", "The print program runs only on Windows.");
test.describe.configure({ mode: "serial" });

let pc: PairedPc | undefined;
test.afterAll(async () => pc?.close());

const orderOf = async (number: number) =>
  (await db.from("orders").select("id, stage").eq("order_number", number).single()).data as { id: string; stage: string };

test("a cash order prints only after approval, and can be reprinted from a page", async ({ page }) => {
  test.setTimeout(300_000);
  await signInOwner(page);
  pc = await pairAndStart(page, `Cash PC ${Date.now()}`);
  await switchPrinter(page, pc.printerId, true);
  await db.from("devices").update({ last_seen_at: null }).eq("id", SAMPLE_PC);

  // A cash order of 3 pages, one side. The program is running with a switched-on printer, and it waits.
  const [number] = fakeOrders(1, { cash: true, pages: 3 });
  const { id } = await orderOf(number!);
  await page.goto("/shop");
  const card = page.getByRole("list", { name: "Waiting for approval" }).getByRole("listitem", { name: `Order ${number}` });
  await expect(card).toBeVisible();
  // Long enough for the program to look at least once: through Realtime, and once a minute.
  await page.waitForTimeout(65_000);
  expect((await orderOf(number!)).stage).toBe("awaiting_approval");
  expect((await db.from("print_jobs").select("id").eq("order_id", id)).data).toEqual([]);

  // Approve: it prints, once.
  page.once("dialog", (dialog) => void dialog.accept());
  await card.getByRole("button", { name: "Cash taken: print" }).click();
  await expect.poll(async () => (await orderOf(number!)).stage, { timeout: 120_000, intervals: [1000] }).toBe("printed");
  expect((await db.from("print_jobs").select("sheets, attempts, stage").eq("order_id", id)).data).toEqual([{ sheets: [1, 2, 3], attempts: 1, stage: "printed" }]);

  // The paper jammed on side 2: reprint from there. Only sheets 2 and 3 print again.
  await page.reload();
  const row = page.getByRole("row", { name: `Order ${number}` });
  await row.getByRole("button", { name: "Reprint…" }).click();
  const form = row.getByRole("form", { name: `Reprint order ${number}` });
  await form.getByLabel("Side (1 to 3)").fill("2");
  await form.getByRole("button", { name: "Reprint from this side" }).click();
  await expect.poll(async () => (await db.from("print_jobs").select("sheets, attempts, stage").eq("order_id", id)).data, { timeout: 120_000, intervals: [1000] }).toEqual([
    { sheets: [2, 3], attempts: 2, stage: "printed" },
  ]);
  expect((await orderOf(number!)).stage).toBe("printed");

  await switchPrinter(page, pc.printerId, false);
});
