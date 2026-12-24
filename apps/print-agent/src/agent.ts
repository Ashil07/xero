// The print program's brain, without any window. In step P2 it pairs, lists printers and sends a sign of life.
// It prints nothing.
import { APP_NAME, describePrinterUse, PRINTER_PROBLEM_MESSAGES, suggestPrinterUse, type ReportedPrinter } from "@print-shop/shared";
import type { SiteCheck } from "./config.ts";
import type { Connected, Connection } from "./connection.ts";
import { pairWithCode, type SavedLogin } from "./pairing.ts";
import { checkPrinter } from "./printer-check.ts";
import { forgetLogin, loadLogin, saveLogin, type Cipher } from "./saved-login.ts";
import { RETRY_MS, startSignOfLife, type LifeStatus, type Pulse } from "./sign-of-life.ts";
import { applyTestSwitch, type TestSwitch } from "./test-printers.ts";
import type { WindowsPrinter } from "./windows-printers.ts";

export const PRINTERS_EVERY_MS = 60_000;

/** One printer, as the window shows it. */
export type ShownPrinter = { name: string; ready: boolean; message: string; abilities: string; testOnly: boolean };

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
};

export type AgentDeps = {
  site: SiteCheck;
  testSwitch: TestSwitch;
  loginFile: string;
  cipher: Cipher;
  listPrinters: () => Promise<WindowsPrinter[]>;
  connect: (login: SavedLogin) => Promise<Connected>;
  send?: typeof fetch;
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
  };
  private listeners = new Set<(status: AgentStatus) => void>();
  private connection: Connection | null = null;
  private stopLife: (() => void) | null = null;
  private timers = new Set<NodeJS.Timeout>();
  private stopped = false;

  private deps: AgentDeps;

  constructor(deps: AgentDeps) {
    this.deps = deps;
    const sw = deps.testSwitch;
    if (sw.state === "on") this.status.testSwitch = `Test switch on: ${[...sw.printers.keys()].join(", ")} count as test-only printers.`;
    if (sw.state === "refused") this.status.testSwitch = `Test switch ignored. ${sw.reason}`;
    if (sw.state === "invalid") this.status.testSwitch = `Test switch ignored: ${sw.error}`;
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
    const connected = await this.deps.connect(login);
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
  }

  private async checkPrinters(): Promise<void> {
    if (this.stopped || !this.connection) return;
    let reported: ReportedPrinter[];
    try {
      const fromWindows = (await this.deps.listPrinters()).map(checkPrinter);
      const { printers, notFound } = applyTestSwitch(fromWindows, this.deps.testSwitch);
      reported = printers;
      this.update({
        printers: printers.map(showPrinter),
        suggestion: suggestionText(printers),
        printersMessage: notFound.length ? `The test switch names printers Windows does not have: ${notFound.join(", ")}.` : null,
      });
    } catch (error) {
      this.update({ printersMessage: (error as Error).message });
      return this.later(() => this.checkPrinters(), PRINTERS_EVERY_MS);
    }

    const pulse: Pulse = await this.connection.reportPrinters(reported).catch(() => "no-internet" as const);
    if (pulse === "removed") return this.removed();
    if (pulse === "no-internet") this.update({ printersMessage: "The printer list will reach the dashboard when the internet is back." });
    this.later(() => this.checkPrinters(), pulse === "ok" ? PRINTERS_EVERY_MS : RETRY_MS);
  }

  private async removed(): Promise<void> {
    this.stopEverything();
    await this.connection?.close().catch(() => undefined);
    this.connection = null;
    await forgetLogin(this.deps.loginFile);
    this.update({ stage: "needs-pairing", message: REMOVED, shopName: null, deviceName: null, life: { state: "removed", lastSentAt: null } });
  }

  private stopEverything(): void {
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

function showPrinter(printer: ReportedPrinter): ShownPrinter {
  return {
    name: printer.name,
    ready: printer.problem === null,
    message: printer.problem ? PRINTER_PROBLEM_MESSAGES[printer.problem] : "Ready.",
    abilities: `Can print ${describePrinterUse({ bw: true, colour: printer.colour, doubleSided: printer.doubleSided })}.`,
    testOnly: printer.testOnly,
  };
}

function suggestionText(printers: ReportedPrinter[]): string | null {
  const suggestion = suggestPrinterUse(printers);
  if (!suggestion) return null;
  return `${suggestion.printer.name} is the only printer that can print orders. Suggested: use it for ${describePrinterUse(suggestion.use)}. The owner switches it on in the dashboard, under PC and printers.`;
}
