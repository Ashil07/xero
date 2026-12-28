// The print program's brain, without any window. It pairs, lists printers, sends a sign of life
// and prints the queue (see print-queue.ts).
import { APP_NAME, describePrinterUse, PRINTER_PROBLEM_MESSAGES, suggestPrinterUse, type ReportedPrinter } from "@print-shop/shared";
import type { SiteCheck } from "./config.ts";
import type { Connected, Connection } from "./connection.ts";
import { pairWithCode, type SavedLogin } from "./pairing.ts";
import { PrintQueue, type Activity } from "./print-queue.ts";
import { checkPrinter } from "./printer-check.ts";
import { forgetLogin, loadLogin, saveLogin, type Cipher } from "./saved-login.ts";
import { RETRY_MS, startSignOfLife, type LifeStatus, type Pulse } from "./sign-of-life.ts";
import { mayPrintOn } from "./print-settings.ts";
import { allowedRealPrinters, type RealSwitch } from "./real-printers.ts";
import { applyTestSwitch, type TestSwitch } from "./test-printers.ts";
import type { WindowsPrinter } from "./windows-printers.ts";

export const PRINTERS_EVERY_MS = 60_000;

/** One printer, as the window shows it. */
/** `note`: why the program does not use a printer that Windows says is ready, or null if it may use it. */
export type ShownPrinter = { name: string; ready: boolean; message: string; abilities: string; testOnly: boolean; note: string | null };

/** Everything the window may know. Never the login or any key. */
export type AgentStatus = {
  appName: string;
  stage: "starting" | "needs-pairing" | "pairing" | "connecting" | "running" | "stopped";
  message: string | null;
  shopName: string | null;
  deviceName: string | null;
  life: { state: LifeStatus["state"]; lastSentAt: string | null };
  printers: ShownPrinter[];
  printersMessage: string | null;
  suggestion: string | null;
  testSwitch: string | null;
  /** What the real-printer switch allows, in plain words. */
  realSwitch: string | null;
  /** What the printing is doing now, in plain words. */
  printing: string | null;
  lastPrinted: string | null;
};

export type AgentDeps = {
  site: SiteCheck;
  testSwitch: TestSwitch;
  realSwitch?: RealSwitch;
  loginFile: string;
  cipher: Cipher;
  listPrinters: () => Promise<WindowsPrinter[]>;
  connect: (login: SavedLogin, siteUrl: string) => Promise<Connected>;
  isPackaged: boolean;
  /** Where job files and the print log are kept on the PC. */
  jobsFolder: string;
  printLogFile: string;
  send?: typeof fetch;
  /** Replaced only in tests. */
  makeQueue?: (deps: ConstructorParameters<typeof PrintQueue>[0]) => Pick<PrintQueue, "start" | "stop" | "check">;
};

const REMOVED = "The shop owner removed this PC. To use it again, ask the owner for a new code on the dashboard, under PC and printers.";

export class Agent {
  private status: AgentStatus = {
    appName: APP_NAME,
    stage: "starting",
    message: null,
    shopName: null,
    deviceName: null,
    life: { state: "starting", lastSentAt: null },
    printers: [],
    printersMessage: null,
    suggestion: null,
    testSwitch: null,
    realSwitch: null,
    printing: null,
    lastPrinted: null,
  };
  private listeners = new Set<(status: AgentStatus) => void>();
  private connection: Connection | null = null;
  private stopLife: (() => void) | null = null;
  private queue: Pick<PrintQueue, "start" | "stop" | "check"> | null = null;
  /** What Windows last said about each printer, so only ready printers are used. */
  private reported: ReportedPrinter[] = [];
  private timers = new Set<NodeJS.Timeout>();
  private stopped = false;

  private deps: AgentDeps;
  private realPrinters: ReadonlySet<string> = new Set();

  constructor(deps: AgentDeps) {
    this.deps = deps;
    const sw = deps.testSwitch;
    if (sw.state === "on") this.status.testSwitch = `Test switch on: ${[...sw.printers.keys()].join(", ")} count as test-only printers.`;
    if (sw.state === "refused") this.status.testSwitch = `Test switch ignored. ${sw.reason}`;
    if (sw.state === "invalid") this.status.testSwitch = `Test switch ignored: ${sw.error}`;
    const real = deps.realSwitch ?? { state: "off" };
    if (real.state === "on") this.status.realSwitch = `Real printers allowed: ${[...real.printers].join(", ")}. Orders for them print on paper.`;
    if (real.state === "ignored") this.status.realSwitch = `Real-printer switch ignored. ${real.reason}`;
    if (real.state === "invalid") this.status.realSwitch = `Real-printer switch ignored: ${real.error}`;
    this.realPrinters = allowedRealPrinters(real);
  }

  getStatus(): AgentStatus {
    return structuredClone(this.status);
  }

  onChange(listener: (status: AgentStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(): Promise<void> {
    if (!this.deps.site.ok) return this.update({ stage: "stopped", message: this.deps.site.error });
    const saved = await loadLogin(this.deps.loginFile, this.deps.cipher);
    if (saved === "none") return this.update({ stage: "needs-pairing", message: null });
    if (saved === "unreadable") {
      return this.update({ stage: "needs-pairing", message: "The saved login could not be read on this PC. Ask the owner for a new code to pair it again." });
    }
    await this.run(saved);
  }

  /** Called when someone types the owner's code into the window. */
  async pair(code: string): Promise<void> {
    if (!this.deps.site.ok || (this.status.stage !== "needs-pairing" && this.status.stage !== "stopped")) return;
    this.update({ stage: "pairing", message: null });
    const paired = await pairWithCode(this.deps.site.url, code, this.deps.send);
    if (!paired.ok) return this.update({ stage: "needs-pairing", message: paired.error });
    try {
      await saveLogin(this.deps.loginFile, paired.login, this.deps.cipher);
    } catch (error) {
      return this.update({ stage: "needs-pairing", message: (error as Error).message });
    }
    await this.run(paired.login);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.stopEverything();
    await this.connection?.close().catch(() => undefined);
    this.connection = null;
  }

  private async run(login: SavedLogin): Promise<void> {
    if (this.stopped) return;
    this.update({ stage: "connecting", message: null, shopName: login.shopName, deviceName: login.deviceName });
    const connected = await this.deps.connect(login, this.deps.site.ok ? this.deps.site.url : "");
    if (this.stopped) return;
    if (!connected.ok) {
      if (connected.pulse === "removed") return this.removed();
      this.update({ message: "No internet. Trying again in a few seconds…", life: { state: "no-internet", lastSentAt: null } });
      return this.later(() => this.run(login), RETRY_MS);
    }

    this.connection = connected.connection;
    this.update({ stage: "running", message: null });
    this.stopLife = startSignOfLife(
      () => connected.connection.heartbeat(),
      (life) => {
        if (life.state === "removed") return void this.removed();
        this.update({ life: { state: life.state, lastSentAt: "lastSentAt" in life && life.lastSentAt ? life.lastSentAt.toISOString() : null } });
      },
    );
    await this.checkPrinters();
    this.startQueue(connected.connection);
  }

  /** Starts printing the queue. It runs on its own, so the window stays responsive. */
  private startQueue(connection: Connection): void {
    if (this.queue || this.stopped) return;
    const make = this.deps.makeQueue ?? ((deps) => new PrintQueue(deps));
    this.queue = make({
      db: connection.queue,
      isPackaged: this.deps.isPackaged,
      realPrinters: this.realPrinters,
      folder: this.deps.jobsFolder,
      logFile: this.deps.printLogFile,
      windowsReady: (name) => this.reported.some((printer) => printer.name === name && printer.problem === null),
      onActivity: (activity, last) =>
        this.update({ printing: activityText(activity), lastPrinted: last ? `Last: order #${last.orderNumber} ${last.result}.` : null }),
      onRemoved: () => void this.removed(),
    });
    // A damaged print log stops printing, rather than risk printing a job twice.
    this.queue.start().catch((error: Error) => this.update({ printing: `Printing stopped: ${error.message} Ask the developer before printing again.` }));
  }

  private async checkPrinters(): Promise<void> {
    if (this.stopped || !this.connection) return;
    let reported: ReportedPrinter[];
    try {
      const fromWindows = (await this.deps.listPrinters()).map(checkPrinter);
      const { printers, notFound } = applyTestSwitch(fromWindows, this.deps.testSwitch);
      reported = printers;
      this.reported = printers;
      this.update({
        printers: printers.map((printer) => showPrinter(printer, this.deps.isPackaged, this.realPrinters)),
        suggestion: suggestionText(printers),
        printersMessage: switchWarnings(notFound, [...this.realPrinters].filter((name) => !printers.some((printer) => printer.name === name))),
      });
    } catch (error) {
      this.update({ printersMessage: (error as Error).message });
      return this.later(() => this.checkPrinters(), PRINTERS_EVERY_MS);
    }

    const pulse: Pulse = await this.connection.reportPrinters(reported).catch(() => "no-internet" as const);
    if (pulse === "removed") return this.removed();
    if (pulse === "no-internet") this.update({ printersMessage: "The printer list will reach the dashboard when the internet is back." });
    // A printer may have become ready, so look for work.
    void this.queue?.check();
    this.later(() => this.checkPrinters(), pulse === "ok" ? PRINTERS_EVERY_MS : RETRY_MS);
  }

  private async removed(): Promise<void> {
    this.stopEverything();
    await this.connection?.close().catch(() => undefined);
    this.connection = null;
    await forgetLogin(this.deps.loginFile);
    this.update({
      stage: "needs-pairing",
      message: REMOVED,
      shopName: null,
      deviceName: null,
      life: { state: "removed", lastSentAt: null },
      printing: null,
    });
  }

  private stopEverything(): void {
    this.queue?.stop();
    this.queue = null;
    this.stopLife?.();
    this.stopLife = null;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }

  private later(run: () => Promise<void>, ms: number): void {
    if (this.stopped) return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      void run();
    }, ms);
    this.timers.add(timer);
  }

  private update(change: Partial<AgentStatus>): void {
    this.status = { ...this.status, ...change };
    const copy = this.getStatus();
    for (const listener of this.listeners) listener(copy);
  }
}

function showPrinter(printer: ReportedPrinter, isPackaged: boolean, realPrinters: ReadonlySet<string>): ShownPrinter {
  // A printer Windows says is ready, but that this copy of the program will not use, says why. Never skipped in silence.
  const allowed = mayPrintOn(printer, isPackaged, realPrinters);
  const note = printer.problem === null && !allowed.ok ? allowed.reason : null;
  return {
    note,
    name: printer.name,
    ready: printer.problem === null,
    message: printer.problem ? PRINTER_PROBLEM_MESSAGES[printer.problem] : "Ready.",
    abilities: `Can print ${describePrinterUse({ bw: true, colour: printer.colour, doubleSided: printer.doubleSided })}.`,
    testOnly: printer.testOnly,
  };
}

/** A name in either switch that Windows does not have is shown, never ignored: it is usually a typing mistake. */
function switchWarnings(testNotFound: string[], realNotFound: string[]): string | null {
  const lines = [];
  if (testNotFound.length) lines.push(`The test switch names printers Windows does not have: ${testNotFound.join(", ")}.`);
  if (realNotFound.length) lines.push(`The real-printer switch names printers Windows does not have: ${realNotFound.join(", ")}. Copy the exact name from Printers & scanners.`);
  return lines.length ? lines.join(" ") : null;
}

function activityText(activities: Activity[]): string {
  if (activities.length === 0) return "Waiting for orders.";
  return activities
    .map((activity) => {
      if (activity.state === "downloading") return `Getting order #${activity.orderNumber} ready for ${activity.printer}…`;
      if (activity.state === "printing") return `Printing order #${activity.orderNumber} on ${activity.printer}…`;
      return `${activity.count === 1 ? "1 result" : `${activity.count} results`} will be sent when the internet is back. Nothing more prints until then.`;
    })
    .join(" ");
}

function suggestionText(printers: ReportedPrinter[]): string | null {
  const suggestion = suggestPrinterUse(printers);
  if (!suggestion) return null;
  return `${suggestion.printer.name} is the only printer that can print orders. Suggested: use it for ${describePrinterUse(suggestion.use)}. The owner switches it on in the dashboard, under PC and printers.`;
}
