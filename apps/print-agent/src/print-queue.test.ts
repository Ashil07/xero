import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readPrintLog, writePrintLog, type Result } from "./print-log.ts";
import { PrintQueue, type QueueDb, type QueueDeps, type QueuePrinter } from "./print-queue.ts";
import type { Job, PrintOptions } from "./print-settings.ts";

const PDF = Buffer.from("%PDF-1.7 pretend print-ready file");
const SHA = createHash("sha256").update(PDF).digest("hex");
const TEST_PRINTER: QueuePrinter = { id: "p1", name: "Test Shop Printer", enabled: true, testOnly: true };

const job = (n: number): Job => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  orderId: `order-${n}`,
  orderNumber: 1000 + n,
  sheets: [1],
  sheetCount: 1,
  copies: 1,
  colour: false,
  colourSheets: [],
  doubleSided: false,
});

/** A pretend database that behaves like start_print_job and finish_print_job. */
function fakeShop(jobs: Job[], printers: QueuePrinter[] = [TEST_PRINTER], printerOf: Record<string, string> = {}) {
  // A job given a printer only prints there. Others print on any printer.
  const rows = jobs.map((j) => ({ job: j, stage: "queued", attempts: 0, printer: printerOf[j.id] as string | undefined }));
  const mine = (printerId: string) => (row: (typeof rows)[number]) => row.printer === undefined || row.printer === printerId;
  const shop: { online: boolean; removed: boolean; rows: typeof rows; db: QueueDb } = {
    online: true,
    removed: false,
    rows,
    db: {
      myPrinters: async () => (shop.removed ? "removed" : shop.online ? printers : "no-internet"),
      myPrintingJobs: async () => (shop.online ? rows.filter((row) => row.stage === "printing").map((row) => row.job.id) : "no-internet"),
      nextJobs: async (printerId, limit) =>
        shop.online ? rows.filter((row) => row.stage === "queued" && mine(printerId)(row)).slice(0, limit).map((row) => row.job) : "no-internet",
      startJob: async (printerId) => {
        if (!shop.online) return "no-internet";
        if (rows.some((row) => row.stage === "printing" && row.printer === printerId)) return null;
        const row = rows.find((r) => r.stage === "queued" && mine(printerId)(r));
        if (!row) return null;
        row.stage = "printing";
        row.printer = printerId;
        row.attempts++;
        return row.job;
      },
      finishJob: async (result: Result) => {
        if (!shop.online) return "no-internet";
        const row = rows.find((r) => r.job.id === result.jobId);
        if (!row) return "refused";
        if (row.stage === result.result) return "ok";
        if (row.stage !== "printing") return "refused";
        row.stage = result.result;
        return "ok";
      },
      fileLink: async (id: string) => (shop.online ? { url: `https://files.test/${id}`, sha256: SHA } : { error: "No internet.", retry: true }),
      onJobsChanged: () => () => undefined,
    },
  };
  return shop;
}

let folder: string;
let logFile: string;
let queue: PrintQueue | undefined;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "print-agent-"));
  logFile = path.join(folder, "print-log.json");
});
afterEach(async () => {
  queue?.stop();
  queue = undefined;
  await rm(folder, { recursive: true, force: true });
});

/** A queue with a pretend Windows that records what it was sent. */
function makeQueue(db: QueueDb, change: Partial<QueueDeps> = {}) {
  const sent: { file: string; options: PrintOptions; printingInLog: string | null }[] = [];
  const removed: number[] = [];
  queue = new PrintQueue({
    db,
    isPackaged: false,
    folder: path.join(folder, "jobs"),
    logFile,
    windowsReady: () => true,
    onActivity: () => undefined,
    onRemoved: () => removed.push(1),
    download: async (_url, sha, file) => {
      if (sha !== SHA) return { ok: false, error: "bad", retry: true };
      await writeFile(file, PDF);
      return { ok: true };
    },
    send: async (file, options) => {
      sent.push({ file: path.basename(file), options, printingInLog: (await readPrintLog(logFile)).printing[0]?.jobId ?? null });
    },
    watch: async () => ({ result: "printed" }),
    checkEveryMs: 60 * 60_000,
    ...change,
  });
  return { queue, sent, removed };
}

describe("printing the queue", () => {
  it("prints ten orders once each, in the order they were queued", async () => {
    const jobs = Array.from({ length: 10 }, (_, i) => job(i + 1));
    const shop = fakeShop(jobs);
    const { queue, sent } = makeQueue(shop.db);
    await queue.start();

    expect(sent.map((s) => s.file)).toEqual(jobs.map((j) => `order-${j.orderNumber}-${j.id.slice(0, 8)}.pdf`));
    expect(shop.rows.map((row) => [row.stage, row.attempts])).toEqual(jobs.map(() => ["printed", 1]));
    expect(sent.every((s) => s.options.printer === "Test Shop Printer")).toBe(true);
  });

  it("prints each copy in turn from the one-copy file, waiting for each to leave the Windows queue", async () => {
    const twoCopies = { ...job(1), sheets: [1, 2, 3, 4, 5, 6], sheetCount: 6, copies: 2 };
    const shop = fakeShop([twoCopies]);
    const order: string[] = [];
    const { queue, sent } = makeQueue(shop.db, {
      send: async (_file, options) => void order.push(`send ${options.pages ?? "whole"}`),
      watch: async () => (order.push("left the queue"), { result: "printed" }),
    });
    await queue.start();
    expect(order).toEqual(["send whole", "left the queue", "send whole", "left the queue"]);
    expect(sent).toEqual([]);
    expect(shop.rows[0]!).toMatchObject({ stage: "printed", attempts: 1 });
  });

  it("stops after a copy with a problem, and says which copy", async () => {
    const threeCopies = { ...job(1), sheets: [1, 2, 3], sheetCount: 3, copies: 3 };
    const shop = fakeShop([threeCopies]);
    let sends = 0;
    const { queue } = makeQueue(shop.db, {
      send: async () => void sends++,
      watch: async () => (sends === 2 ? { result: "failed", reason: "PaperOut" } : { result: "printed" }),
    });
    await queue.start();
    expect(sends).toBe(2);
    expect(shop.rows[0]!.stage).toBe("failed");
  });

  it("refuses a job whose sheets and copies do not add up, sending nothing", async () => {
    const odd = { ...job(1), sheets: [1, 2, 3], sheetCount: 3, copies: 2 };
    const shop = fakeShop([odd]);
    const { queue, sent } = makeQueue(shop.db);
    await queue.start();
    expect(sent).toEqual([]);
    expect(shop.rows[0]!).toMatchObject({ stage: "failed", attempts: 1 });
  });

  it("saves 'about to print' before anything reaches Windows", async () => {
    const shop = fakeShop([job(1)]);
    const { queue, sent } = makeQueue(shop.db);
    await queue.start();
    expect(sent[0]!.printingInLog).toBe(job(1).id);
    expect((await readPrintLog(logFile)).printing).toEqual([]);
  });

  it("deletes the PC's copy as soon as a job has printed", async () => {
    const { queue } = makeQueue(fakeShop([job(1), job(2)]).db);
    await queue.start();
    expect(await readdir(path.join(folder, "jobs"))).toEqual([]);
  });

  it("never prints on a printer it is not allowed to use", async () => {
    for (const printer of [
      { ...TEST_PRINTER, name: "Microsoft Print to PDF" },
      { ...TEST_PRINTER, name: "HP LaserJet", testOnly: false },
      { ...TEST_PRINTER, enabled: false },
    ]) {
      const shop = fakeShop([job(1)], [printer]);
      const { queue, sent } = makeQueue(shop.db);
      await queue.start();
      queue.stop();
      expect(sent).toEqual([]);
      expect(shop.rows[0]!.stage).toBe("queued");
    }
  });

  it("a developer's copy prints on a real printer only when the real-printer switch names it", async () => {
    const hp = { id: "hp", name: "HP Laser MFP 131 133 135-138", enabled: true, testOnly: false };
    // Without the switch: nothing is taken, nothing is sent, and the job stays waiting for its printer.
    const shop = fakeShop([job(1)], [hp]);
    const without = makeQueue(shop.db);
    await without.queue.start();
    without.queue.stop();
    expect(without.sent).toEqual([]);
    expect(shop.rows[0]!).toMatchObject({ stage: "queued", attempts: 0 });

    // With the switch naming it: it prints once.
    const withSwitch = makeQueue(shop.db, { realPrinters: new Set([hp.name]) });
    await withSwitch.queue.start();
    expect(withSwitch.sent.map((s) => s.options.printer)).toEqual([hp.name]);
    expect(shop.rows[0]!).toMatchObject({ stage: "printed", attempts: 1 });
  });

  it("waits while Windows says the printer is not ready", async () => {
    const shop = fakeShop([job(1)]);
    const { queue, sent } = makeQueue(shop.db, { windowsReady: () => false });
    await queue.start();
    expect(sent).toEqual([]);
    expect(shop.rows[0]!.stage).toBe("queued");
  });

  it("never takes a job whose file did not download correctly", async () => {
    const shop = fakeShop([job(1)]);
    shop.db.fileLink = async () => ({ url: "https://files.test/x", sha256: "f".repeat(64) });
    const { queue, sent } = makeQueue(shop.db);
    await queue.start();
    expect(sent).toEqual([]);
    expect(shop.rows[0]!).toMatchObject({ stage: "queued", attempts: 0 });
  });

  it("a job whose file can never be downloaded is marked failed, sends nothing to Windows and does not block the printer", async () => {
    const shop = fakeShop([job(1), job(2)]);
    const link = shop.db.fileLink;
    shop.db.fileLink = async (id) => (id === job(1).id ? { error: "The print-ready file is missing.", retry: false } : link(id));
    const { queue, sent } = makeQueue(shop.db);
    await queue.start();
    expect(shop.rows.map((row) => [row.stage, row.attempts])).toEqual([
      ["failed", 1],
      ["printed", 1],
    ]);
    expect(sent.map((s) => s.file)).toEqual([`order-1002-${job(2).id.slice(0, 8)}.pdf`]);
  });

  it("keeps a result on the PC while the internet is down, prints nothing more, and sends it later", async () => {
    const shop = fakeShop([job(1), job(2)]);
    const { queue, sent } = makeQueue(shop.db, {
      watch: async () => {
        shop.online = false;
        return { result: "printed" };
      },
    });
    await queue.start();
    expect(sent).toHaveLength(1);
    expect(shop.rows.map((row) => row.stage)).toEqual(["printing", "queued"]);
    expect((await readPrintLog(logFile)).results).toEqual([{ jobId: job(1).id, result: "printed", reason: null }]);

    shop.online = true;
    queue.stop();
    const later = makeQueue(shop.db);
    await later.queue.start();
    expect(shop.rows.map((row) => [row.stage, row.attempts])).toEqual([
      ["printed", 1],
      ["printed", 1],
    ]);
    expect(later.sent.map((s) => s.file)).toEqual([`order-1002-${job(2).id.slice(0, 8)}.pdf`]);
  });

  it("after a crash in the middle of a job, reports it unsure and never sends it again", async () => {
    const shop = fakeShop([job(1), job(2)]);
    shop.rows[0]!.stage = "printing";
    shop.rows[0]!.attempts = 1;
    await writePrintLog(logFile, { printing: [{ jobId: job(1).id, printer: "Test Shop Printer", at: "t" }], results: [] });

    const { queue, sent } = makeQueue(shop.db);
    await queue.start();
    expect(shop.rows[0]!).toMatchObject({ stage: "unsure", attempts: 1 });
    expect(sent.map((s) => s.file)).toEqual([`order-1002-${job(2).id.slice(0, 8)}.pdf`]);
  });

  it("after a crash before 'about to print' was saved, the database's printing job is reported unsure, never sent again", async () => {
    const shop = fakeShop([job(1), job(2)]);
    shop.rows[0]!.stage = "printing";
    shop.rows[0]!.attempts = 1;
    shop.rows[0]!.printer = TEST_PRINTER.id;
    // The PC's own log has nothing: it stopped between taking the job and saving.
    const { queue, sent } = makeQueue(shop.db);
    await queue.start();
    expect(shop.rows[0]!).toMatchObject({ stage: "unsure", attempts: 1 });
    expect(sent.map((s) => s.file)).toEqual([`order-1002-${job(2).id.slice(0, 8)}.pdf`]);
  });

  it("prints nothing until it has asked the database what was printing when it stopped", async () => {
    const shop = fakeShop([job(1)]);
    shop.online = false;
    const { queue, sent } = makeQueue(shop.db);
    await queue.start();
    shop.online = true;
    // Back online, it asks first, then prints.
    await queue.check();
    expect(sent).toHaveLength(1);
  });

  it("several printers print at the same time: a long job on one does not hold up the others", async () => {
    const laser = { id: "laser", name: "HP Laser", enabled: true, testOnly: false };
    const colour = { id: "colour", name: "Epson Colour", enabled: true, testOnly: false };
    const shop = fakeShop([job(1), job(2), job(3)], [laser, colour], { [job(1).id]: "laser", [job(2).id]: "colour", [job(3).id]: "colour" });
    let releaseLaser: () => void = () => undefined;
    const laserWaits = new Promise<void>((resolve) => (releaseLaser = resolve));
    const finished: string[] = [];
    const { queue } = makeQueue(shop.db, {
      isPackaged: true,
      send: async () => undefined,
      watch: async (printer) => {
        if (printer === "HP Laser") await laserWaits;
        finished.push(printer);
        return { result: "printed" };
      },
    });
    const started = queue.start();
    // While the laser's job is still in its Windows queue, the colour printer prints both of its jobs.
    await expect.poll(() => finished.filter((name) => name === "Epson Colour").length).toBe(2);
    expect(shop.rows[0]!.stage).toBe("printing");
    releaseLaser();
    await started;
    expect(shop.rows.map((row) => [row.stage, row.attempts])).toEqual([
      ["printed", 1],
      ["printed", 1],
      ["printed", 1],
    ]);
  });

  it("with several printers, every result is sent once", async () => {
    const a = { id: "a", name: "A", enabled: true, testOnly: false };
    const b = { id: "b", name: "B", enabled: true, testOnly: false };
    const jobs = Array.from({ length: 6 }, (_, i) => job(i + 1));
    const shop = fakeShop(jobs, [a, b], Object.fromEntries(jobs.map((j, i) => [j.id, i % 2 ? "b" : "a"])));
    const sends: string[] = [];
    const finish = shop.db.finishJob;
    shop.db.finishJob = async (result) => (sends.push(result.jobId), finish(result));
    const { queue } = makeQueue(shop.db, { isPackaged: true, send: async () => undefined });
    await queue.start();
    expect(shop.rows.every((row) => row.stage === "printed" && row.attempts === 1)).toBe(true);
    expect(sends.sort()).toEqual(jobs.map((j) => j.id).sort());
  });

  it("marks a job failed, not printed, when Windows refuses it, and does not try again", async () => {
    const shop = fakeShop([job(1)]);
    let tries = 0;
    const { queue } = makeQueue(shop.db, {
      send: async () => {
        tries++;
        throw new Error("SumatraPDF stopped");
      },
    });
    await queue.start();
    await queue.check();
    expect(tries).toBe(1);
    expect(shop.rows[0]!).toMatchObject({ stage: "failed", attempts: 1 });
  });

  it("marks a job failed when Windows showed a problem", async () => {
    const shop = fakeShop([job(1)]);
    const { queue } = makeQueue(shop.db, { watch: async () => ({ result: "failed", reason: "PaperOut" }) });
    await queue.start();
    expect(shop.rows[0]!.stage).toBe("failed");
  });

  it("stops when the owner removed the PC", async () => {
    const shop = fakeShop([job(1)]);
    shop.removed = true;
    const { queue, sent, removed } = makeQueue(shop.db);
    await queue.start();
    expect(removed).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it("deletes files of jobs that are no longer coming up, such as cancelled ones", async () => {
    await rm(path.join(folder, "jobs"), { recursive: true, force: true });
    const shop = fakeShop([]);
    const { queue } = makeQueue(shop.db);
    await queue.start();
    await writeFile(path.join(folder, "jobs", "order-9-cancelled.pdf"), PDF);
    await writeFile(path.join(folder, "jobs", "order-9-cancelled.pdf.part"), PDF);
    await queue.check();
    expect(await readdir(path.join(folder, "jobs"))).toEqual([]);
  });
});
