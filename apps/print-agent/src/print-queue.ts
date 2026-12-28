// Prints the shop's queue, one job at a time on each printer, in the order the jobs were queued.
// Each printer has its own loop, so a long job on one does not hold up the others.
//
// For each job: download it early and check its hash, take it with start_print_job, save "about to print"
// on the PC, send it to Windows, wait until it leaves the Windows queue, then save and report the result.
// A result that cannot be sent is kept on the PC and sent later. Nothing else prints until it is sent.
// A job is never sent to Windows twice by the program: reprints are the shopkeeper's choice.
// After a restart, every job this PC's printers were printing is reported "unsure" before anything else prints.
import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { deleteCopy, downloadChecked, hashOf, type Downloaded } from "./downloads.ts";
import { afterRestart, markUnsure, readPrintLog, writePrintLog, type PrintLog, type Result } from "./print-log.ts";
import { jobFileName, mayPrintOn, printPlan, type Job, type PrintOptions } from "./print-settings.ts";
import { sendToWindows, waitForQueue, windowsQueue, type QueueEnd } from "./windows-print.ts";

export type QueuePrinter = { id: string; name: string; enabled: boolean; testOnly: boolean };
export type Answer = "ok" | "no-internet" | "removed";

/** What the queue needs from the database and our website. */
export type QueueDb = {
  myPrinters(): Promise<QueuePrinter[] | Exclude<Answer, "ok">>;
  /** The jobs the database says are printing on this PC's printers. */
  myPrintingJobs(): Promise<string[] | Exclude<Answer, "ok">>;
  nextJobs(printerId: string, limit: number): Promise<Job[] | Exclude<Answer, "ok">>;
  startJob(printerId: string): Promise<Job | null | Exclude<Answer, "ok">>;
  /** "refused": the database will never take this result, for example the job is not this PC's. */
  finishJob(result: Result): Promise<Answer | "refused">;
  fileLink(jobId: string): Promise<{ url: string; sha256: string } | { error: string; retry: boolean }>;
  onJobsChanged(run: () => void): () => void;
};

export type Activity =
  | { state: "downloading"; printer: string; orderNumber: number }
  | { state: "printing"; printer: string; orderNumber: number }
  | { state: "waiting-to-send"; count: number };

export type QueueDeps = {
  db: QueueDb;
  isPackaged: boolean;
  /** The real printers a developer's copy may print on (PRINT_AGENT_REAL_PRINTERS). Ignored in the installed program. */
  realPrinters?: ReadonlySet<string>;
  /** Where job files are kept on the PC. */
  folder: string;
  logFile: string;
  /** True if Windows last reported this printer as ready. */
  windowsReady: (printerName: string) => boolean;
  /** What each printer is doing now. Empty when nothing is. */
  onActivity: (activities: Activity[], lastResult: { orderNumber: number; result: Result["result"] } | null) => void;
  onRemoved: () => void;
  // Replaced only in tests.
  send?: (file: string, options: PrintOptions) => Promise<void>;
  watch?: (printer: string, document: string) => Promise<QueueEnd>;
  download?: (url: string, sha256: string, file: string) => Promise<Downloaded>;
  checkEveryMs?: number;
};

export const CHECK_EVERY_MS = 60_000;
const PREFETCH = 3;

export class PrintQueue {
  private log: PrintLog = { printing: [], results: [] };
  /** False until the database has said which jobs were printing when the program last stopped. */
  private recovered = false;
  private activities = new Map<string, Activity>();
  private waitingToSend = 0;
  // Saving the log and sending results each happen one at a time, even with several printers.
  private writing: Promise<void> = Promise.resolve();
  private sending: Promise<boolean> = Promise.resolve(true);
  private running = false;
  private again = false;
  private stopped = false;
  private stopListening: (() => void) | null = null;
  private timer: NodeJS.Timeout | null = null;
  private lastResult: { orderNumber: number; result: Result["result"] } | null = null;
  /** The hash of each job's file, so a file already on the PC is used without asking the website again. */
  private hashes = new Map<string, string>();
  private deps: QueueDeps;

  constructor(deps: QueueDeps) {
    this.deps = deps;
  }

  async start(): Promise<void> {
    await mkdir(this.deps.folder, { recursive: true });
    // A job still marked "printing" was cut off by a crash. It is reported unsure, never printed again.
    this.log = afterRestart(await readPrintLog(this.deps.logFile));
    await this.save();
    this.stopListening = this.deps.db.onJobsChanged(() => this.check());
    const every = this.deps.checkEveryMs ?? CHECK_EVERY_MS;
    const tick = () => {
      this.timer = setTimeout(() => {
        this.check();
        tick();
      }, every);
    };
    tick();
    await this.check();
  }

  stop(): void {
    this.stopped = true;
    this.stopListening?.();
    if (this.timer) clearTimeout(this.timer);
  }

  /** Looks for work now. Safe to call often: only one look runs at a time. */
  check(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return Promise.resolve();
    }
    this.running = true;
    return (async () => {
      try {
        do {
          this.again = false;
          await this.printWhatIsWaiting();
        } while (this.again && !this.stopped);
      } finally {
        this.running = false;
        if (!this.stopped) {
          this.activities.clear();
          this.show();
        }
      }
    })();
  }

  private async printWhatIsWaiting(): Promise<void> {
    if (!(await this.recover())) return;
    if (!(await this.sendResults())) return;
    const printers = await this.deps.db.myPrinters();
    if (printers === "removed") return this.deps.onRemoved();
    if (printers === "no-internet") return;

    const wanted = new Set<string>();
    const usable = printers.filter((printer) => printer.enabled && mayPrintOn(printer, this.deps.isPackaged, this.deps.realPrinters).ok && this.deps.windowsReady(printer.name));
    await Promise.all(
      usable.map(async (printer) => {
        try {
          for (;;) {
            if (this.stopped) return;
            const printed = await this.printNext(printer, wanted);
            if (!printed) return;
            if (!(await this.sendResults())) return;
          }
        } finally {
          this.activities.delete(printer.id);
          this.show();
        }
      }),
    );
    await this.tidyFolder(wanted);
  }

  /**
   * After a restart, asks the database which jobs this PC's printers were printing, and reports them unsure.
   * This also catches a crash between taking a job and saving "about to print". Nothing prints until it is done.
   */
  private async recover(): Promise<boolean> {
    if (this.recovered) return true;
    const printing = await this.deps.db.myPrintingJobs();
    if (printing === "removed") return (this.deps.onRemoved(), false);
    if (printing === "no-internet") return false;
    this.log = markUnsure(this.log, printing);
    await this.save();
    this.recovered = true;
    return true;
  }

  /** Prints the next job on one printer. False if there was nothing it could print. */
  private async printNext(printer: QueuePrinter, wanted: Set<string>): Promise<boolean> {
    const db = this.deps.db;
    const next = await db.nextJobs(printer.id, PREFETCH);
    if (next === "removed") return (this.deps.onRemoved(), false);
    if (next === "no-internet" || next.length === 0) return false;

    // Download the next few early, so a slow line does not hold up the printer.
    let first: Downloaded = { ok: false, error: "", retry: true };
    for (const [i, job] of next.entries()) {
      wanted.add(jobFileName(job));
      if (i === 0) this.show(printer.id, { state: "downloading", printer: printer.name, orderNumber: job.orderNumber });
      const ready = await this.fetchFile(job);
      if (i === 0) first = ready;
    }
    // Print only complete, checked files. If the download may work later, such as when the internet is back, wait.
    // If it never can, such as a missing file, go on: the job is taken below and marked failed, so it does not
    // block the printer, and nothing reaches Windows.
    if (!first.ok && first.retry) return false;

    const job = await db.startJob(printer.id);
    if (job === "removed") return (this.deps.onRemoved(), false);
    if (job === "no-internet" || job === null) return false;
    const file = path.join(this.deps.folder, jobFileName(job));
    wanted.add(jobFileName(job));

    // The database may give a different job than expected, for example one queued earlier meanwhile.
    const ready = await this.fetchFile(job);
    if (!ready.ok) {
      // Nothing reached Windows, so this is a known problem, not an unsure one.
      await this.saveResult(job, { jobId: job.id, result: "failed", reason: `The file could not be downloaded: ${ready.error}` });
      return true;
    }

    // Saved before anything reaches Windows, so a crash from here on makes this job unsure.
    this.log.printing.push({ jobId: job.id, printer: printer.name, at: new Date().toISOString() });
    await this.save();
    this.show(printer.id, { state: "printing", printer: printer.name, orderNumber: job.orderNumber });

    let end: QueueEnd = { result: "printed" };
    const allowed = mayPrintOn(printer, this.deps.isPackaged, this.deps.realPrinters);
    const plan = printPlan(job, printer.name);
    if (!allowed.ok) {
      end = { result: "failed", reason: allowed.reason };
    } else if (!plan.ok) {
      end = { result: "failed", reason: plan.reason };
    } else {
      // The PDF holds one copy, so each copy is a part. Each part leaves the Windows queue before the next is sent,
      // so the pages come out in order. If one part has a problem, the rest are not sent.
      for (const [i, part] of plan.parts.entries()) {
        try {
          await (this.deps.send ?? sendToWindows)(file, part);
          end = await (this.deps.watch ?? watchWindows)(printer.name, path.basename(file, ".pdf"));
        } catch {
          end = { result: "failed", reason: "Windows did not accept the job. Check the printer, then reprint." };
        }
        if (end.result === "failed") {
          if (plan.parts.length > 1) end = { result: "failed", reason: `Copy ${i + 1} of ${plan.parts.length}: ${end.reason}` };
          break;
        }
      }
    }
    await this.saveResult(job, { jobId: job.id, result: end.result, reason: end.result === "failed" ? end.reason : null });
    return true;
  }

  private async fetchFile(job: Job): Promise<Downloaded> {
    const file = path.join(this.deps.folder, jobFileName(job));
    const known = this.hashes.get(job.id);
    if (known && (await hashOf(file)) === known) return { ok: true };
    const link = await this.deps.db.fileLink(job.id);
    if ("error" in link) return { ok: false, error: link.error, retry: link.retry };
    this.hashes.set(job.id, link.sha256);
    return (this.deps.download ?? downloadChecked)(link.url, link.sha256, file);
  }

  /** Saves how a job ended, deletes the PC's copy and tries to send it. */
  private async saveResult(job: Job, result: Result): Promise<void> {
    this.log.results.push(result);
    this.log.printing = this.log.printing.filter((entry) => entry.jobId !== job.id);
    await this.save();
    // The PC deletes its copy as soon as a job is done. A reprint downloads it again.
    await deleteCopy(path.join(this.deps.folder, jobFileName(job)));
    this.hashes.delete(job.id);
    this.lastResult = { orderNumber: job.orderNumber, result: result.result };
  }

  /** Sends saved results in order, one call at a time. False while any is still waiting, so nothing more prints. */
  private sendResults(): Promise<boolean> {
    this.sending = this.sending.then(() => this.sendResultsNow());
    return this.sending;
  }

  private async sendResultsNow(): Promise<boolean> {
    while (this.log.results.length > 0) {
      const answer = await this.deps.db.finishJob(this.log.results[0]!);
      if (answer === "removed") return (this.deps.onRemoved(), false);
      if (answer === "no-internet") {
        this.waitingToSend = this.log.results.length;
        this.show();
        return false;
      }
      this.log.results.shift();
      await this.save();
    }
    this.waitingToSend = 0;
    return true;
  }

  /** Saves the log, one write at a time. Writes what the log holds when the write starts. */
  private save(): Promise<void> {
    this.writing = this.writing.catch(() => undefined).then(() => writePrintLog(this.deps.logFile, this.log));
    return this.writing;
  }

  /** Deletes files of jobs that are no longer coming up, such as cancelled ones. */
  private async tidyFolder(wanted: Set<string>): Promise<void> {
    const names = await readdir(this.deps.folder).catch(() => [] as string[]);
    for (const name of names) {
      const base = name.endsWith(".part") ? name.slice(0, -5) : name;
      if (!wanted.has(base)) await deleteCopy(path.join(this.deps.folder, base));
    }
  }

  /** Records what a printer is doing, then tells the window. */
  private show(printerId?: string, activity?: Activity): void {
    if (printerId && activity) this.activities.set(printerId, activity);
    const all = [...this.activities.values()];
    if (this.waitingToSend > 0) all.push({ state: "waiting-to-send", count: this.waitingToSend });
    this.deps.onActivity(all, this.lastResult);
  }
}

function watchWindows(printer: string, document: string): Promise<QueueEnd> {
  return waitForQueue(
    () => windowsQueue(printer, document),
    (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  );
}
