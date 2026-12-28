import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ReportedPrinter } from "@print-shop/shared";
import { Agent, type AgentDeps, type AgentStatus } from "./agent.ts";
import type { Connected } from "./connection.ts";
import type { SavedLogin } from "./pairing.ts";
import { loadLogin, saveLogin, type Cipher } from "./saved-login.ts";
import type { Pulse } from "./sign-of-life.ts";
import { NOT_ALLOWED_REAL } from "./print-settings.ts";
import { readRealSwitch } from "./real-printers.ts";
import { readTestSwitch } from "./test-printers.ts";
import type { WindowsPrinter } from "./windows-printers.ts";

const LOGIN: SavedLogin = {
  email: "pc-1@devices.invalid",
  password: "long-random-password",
  supabaseUrl: "http://127.0.0.1:54321",
  publishableKey: "sb_publishable_abc",
  shopName: "Sample Shop",
  deviceName: "Counter PC",
};
const cipher: Cipher = {
  available: async () => true,
  encrypt: async (text) => Buffer.from(text).reverse(),
  decrypt: async (data) => Buffer.from(data).reverse().toString(),
};
const windowsPrinter = (name: string, port: string, change: Partial<WindowsPrinter> = {}): WindowsPrinter => ({
  name,
  port,
  driver: "Some Driver",
  offline: false,
  status: 3,
  error: 2,
  colour: false,
  doubleSided: true,
  a4: true,
  ...change,
});
const LAPTOP = [windowsPrinter("Test Shop Printer", "NUL"), windowsPrinter("Microsoft Print to PDF", "PORTPROMPT:"), windowsPrinter("HP Laser", "USB001")];

/** Waits until the program reaches a state, for up to 3 seconds. The checks below then say what was expected. */
async function until(reached: () => boolean): Promise<void> {
  const end = Date.now() + 3000;
  while (!reached() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
}

let folder: string;
let loginFile: string;
let agent: Agent | undefined;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "print-agent-"));
  loginFile = path.join(folder, "login.bin");
});
afterEach(async () => {
  await agent?.stop();
  agent = undefined;
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/** A pretend database. Records every sign of life and printer report. */
function fakeDatabase(answers: { connect?: Connected["ok"] | "removed" | "no-internet"; heartbeat?: Pulse } = {}) {
  const sent = { heartbeats: 0, reports: [] as ReportedPrinter[][], logins: [] as SavedLogin[] };
  const connect = async (login: SavedLogin): Promise<Connected> => {
    sent.logins.push(login);
    const answer = answers.connect ?? true;
    if (answer === "removed" || answer === "no-internet") return { ok: false, pulse: answer };
    return {
      ok: true,
      connection: {
        heartbeat: async () => (sent.heartbeats++, answers.heartbeat ?? "ok"),
        reportPrinters: async (printers) => (sent.reports.push(printers), "ok"),
        queue: {
          myPrinters: async () => [],
          myPrintingJobs: async () => [],
          nextJobs: async () => [],
          startJob: async () => null,
          finishJob: async () => "ok",
          fileLink: async () => ({ error: "none", retry: false }),
          onJobsChanged: () => () => undefined,
        },
        close: async () => undefined,
      },
    };
  };
  return { sent, connect };
}

function makeAgent(deps: Partial<AgentDeps> & Pick<AgentDeps, "connect">): Agent {
  agent = new Agent({
    site: { ok: true, url: "http://localhost:3000" },
    testSwitch: { state: "off" },
    loginFile,
    cipher,
    listPrinters: async () => LAPTOP,
    send: async () => new Response(JSON.stringify(LOGIN), { status: 200 }),
    isPackaged: false,
    jobsFolder: path.join(folder, "jobs"),
    printLogFile: path.join(folder, "print-log.json"),
    // The real print queue has its own tests in print-queue.test.ts.
    makeQueue: () => ({ start: async () => undefined, stop: () => undefined, check: async () => undefined }),
    ...deps,
  });
  return agent;
}

describe("the print program", () => {
  it("asks for a code when the PC is not paired", async () => {
    const db = fakeDatabase();
    const program = makeAgent({ connect: db.connect });
    await program.start();
    expect(program.getStatus().stage).toBe("needs-pairing");
    expect(db.sent.heartbeats).toBe(0);
  });

  it("after pairing, saves the login, sends a sign of life and reports every printer", async () => {
    const db = fakeDatabase();
    const program = makeAgent({ connect: db.connect });
    await program.start();
    await program.pair("7KQ4-M9TX");
    await until(() => db.sent.reports.length > 0 && program.getStatus().life.state === "online");

    expect(await loadLogin(loginFile, cipher)).toEqual(LOGIN);
    const status = program.getStatus();
    expect(status.stage).toBe("running");
    expect(status.shopName).toBe("Sample Shop");
    expect(status.life.state).toBe("online");
    expect(db.sent.heartbeats).toBe(1);
    expect(db.sent.reports[0]!.map((printer) => [printer.name, printer.problem])).toEqual([
      ["Test Shop Printer", "not_paper"],
      ["Microsoft Print to PDF", "not_paper"],
      ["HP Laser", null],
    ]);
  });

  it("shows each printer, why one cannot be used, and suggests the only usable one", async () => {
    await saveLogin(loginFile, LOGIN, cipher);
    const program = makeAgent({ connect: fakeDatabase().connect });
    await program.start();
    await until(() => program.getStatus().printers.length === 3);

    const { printers, suggestion } = program.getStatus();
    expect(printers).toEqual([
      { name: "Test Shop Printer", ready: false, message: expect.stringContaining("does not print on paper"), abilities: expect.any(String), testOnly: false, note: null },
      { name: "Microsoft Print to PDF", ready: false, message: expect.stringContaining("does not print on paper"), abilities: expect.any(String), testOnly: false, note: null },
      // A developer's copy without the real-printer switch: ready in Windows, but not used, and it says why.
      { name: "HP Laser", ready: true, message: "Ready.", abilities: "Can print black and white and both sides.", testOnly: false, note: NOT_ALLOWED_REAL },
    ]);
    expect(suggestion).toContain("HP Laser is the only printer that can print orders. Suggested: use it for black and white and both sides.");
  });

  it("never treats a paused test printer as ready", async () => {
    await saveLogin(loginFile, LOGIN, cipher);
    const queues: Parameters<NonNullable<AgentDeps["makeQueue"]>>[0][] = [];
    const testSwitch = readTestSwitch("Test Shop Printer", { isPackaged: false, siteUrl: "http://localhost:3000" });
    const program = makeAgent({
      connect: fakeDatabase().connect,
      testSwitch,
      listPrinters: async () => [windowsPrinter("Test Shop Printer", "NUL", { status: 8 })],
      makeQueue: (deps) => (queues.push(deps), { start: async () => undefined, stop: () => undefined, check: async () => undefined }),
    });
    await program.start();
    await until(() => queues.length > 0 && program.getStatus().printers.length > 0);
    expect(queues[0]!.windowsReady("Test Shop Printer")).toBe(false);
    expect(program.getStatus().printers[0]).toMatchObject({ ready: false, message: expect.stringContaining("Paused in Windows"), testOnly: true });
  });

  it("with the real-printer switch, uses the named real printer and says so", async () => {
    await saveLogin(loginFile, LOGIN, cipher);
    const queues: Parameters<NonNullable<AgentDeps["makeQueue"]>>[0][] = [];
    const realSwitch = readRealSwitch("HP Laser", { isPackaged: false, testPrinters: new Set() });
    const program = makeAgent({
      connect: fakeDatabase().connect,
      realSwitch,
      makeQueue: (deps) => (queues.push(deps), { start: async () => undefined, stop: () => undefined, check: async () => undefined }),
    });
    await program.start();
    await until(() => queues.length > 0 && program.getStatus().printers.length === 3);
    expect(program.getStatus().realSwitch).toBe("Real printers allowed: HP Laser. Orders for them print on paper.");
    expect(program.getStatus().printers[2]).toMatchObject({ name: "HP Laser", ready: true, note: null });
    expect([...queues[0]!.realPrinters!]).toEqual(["HP Laser"]);
  });

  it("says when the real-printer switch names a printer Windows does not have", async () => {
    await saveLogin(loginFile, LOGIN, cipher);
    const realSwitch = readRealSwitch("HP Lasr", { isPackaged: false, testPrinters: new Set() });
    const program = makeAgent({ connect: fakeDatabase().connect, realSwitch });
    await program.start();
    await until(() => program.getStatus().printers.length === 3);
    expect(program.getStatus().printersMessage).toBe(
      "The real-printer switch names printers Windows does not have: HP Lasr. Copy the exact name from Printers & scanners.",
    );
    expect(program.getStatus().printers[2]!.note).toBe(NOT_ALLOWED_REAL);
  });

  it("without the real-printer switch, tells the queue no real printer is allowed", async () => {
    await saveLogin(loginFile, LOGIN, cipher);
    const queues: Parameters<NonNullable<AgentDeps["makeQueue"]>>[0][] = [];
    const program = makeAgent({
      connect: fakeDatabase().connect,
      makeQueue: (deps) => (queues.push(deps), { start: async () => undefined, stop: () => undefined, check: async () => undefined }),
    });
    await program.start();
    await until(() => queues.length > 0);
    expect(queues[0]!.realPrinters!.size).toBe(0);
    expect(program.getStatus().realSwitch).toBeNull();
  });

  it("the installed program ignores the real-printer switch and says so", async () => {
    const realSwitch = readRealSwitch("HP Laser", { isPackaged: true, testPrinters: new Set() });
    const program = makeAgent({ connect: fakeDatabase().connect, realSwitch, isPackaged: true });
    expect(program.getStatus().realSwitch).toContain("Real-printer switch ignored.");
  });

  it("counts a test printer as usable only when the test switch names it", async () => {
    await saveLogin(loginFile, LOGIN, cipher);
    const db = fakeDatabase();
    const testSwitch = readTestSwitch("Test Shop Printer=colour", { isPackaged: false, siteUrl: "http://localhost:3000" });
    const program = makeAgent({ connect: db.connect, testSwitch, listPrinters: async () => LAPTOP.slice(0, 2) });
    await program.start();
    await until(() => db.sent.reports.length > 0);

    expect(db.sent.reports[0]![0]).toEqual({ name: "Test Shop Printer", colour: true, doubleSided: false, problem: null, testOnly: true, passingProblem: null });
    expect(program.getStatus().printers[0]!.testOnly).toBe(true);
    expect(program.getStatus().testSwitch).toContain("Test switch on");
  });

  it("shows a wrong code and lets the person try again", async () => {
    const db = fakeDatabase();
    const program = makeAgent({ connect: db.connect, send: async () => new Response(JSON.stringify({ error: "This code does not work." }), { status: 400 }) });
    await program.start();
    await program.pair("AAAA-AAAA");
    expect(program.getStatus()).toMatchObject({ stage: "needs-pairing", message: "This code does not work." });
    expect(await loadLogin(loginFile, cipher)).toBe("none");
  });

  it("forgets the login and asks for a new code when the owner removed the PC", async () => {
    await saveLogin(loginFile, LOGIN, cipher);
    const program = makeAgent({ connect: fakeDatabase({ heartbeat: "removed" }).connect });
    await program.start();
    await until(() => program.getStatus().stage === "needs-pairing");
    expect(program.getStatus()).toMatchObject({ stage: "needs-pairing", message: expect.stringContaining("removed this PC") });
    expect(await loadLogin(loginFile, cipher)).toBe("none");
  });

  it("forgets the login when it cannot sign in because the login was deleted", async () => {
    await saveLogin(loginFile, LOGIN, cipher);
    const program = makeAgent({ connect: fakeDatabase({ connect: "removed" }).connect });
    await program.start();
    expect(program.getStatus().stage).toBe("needs-pairing");
    expect(await loadLogin(loginFile, cipher)).toBe("none");
  });

  it("keeps the login and says no internet when it cannot reach the database", async () => {
    await saveLogin(loginFile, LOGIN, cipher);
    const program = makeAgent({ connect: fakeDatabase({ connect: "no-internet" }).connect });
    await program.start();
    expect(program.getStatus()).toMatchObject({ stage: "connecting", message: expect.stringContaining("No internet") });
    expect(await loadLogin(loginFile, cipher)).toEqual(LOGIN);
  });

  it("says no internet while signs of life fail, without forgetting the login", async () => {
    await saveLogin(loginFile, LOGIN, cipher);
    const program = makeAgent({ connect: fakeDatabase({ heartbeat: "no-internet" }).connect });
    await program.start();
    await until(() => program.getStatus().life.state === "no-internet");
    expect(program.getStatus()).toMatchObject({ stage: "running", life: { state: "no-internet" } });
    expect(await loadLogin(loginFile, cipher)).toEqual(LOGIN);
  });

  it("never shows the login or any key to the window", async () => {
    const seen: AgentStatus[] = [];
    const program = makeAgent({ connect: fakeDatabase().connect });
    program.onChange((status) => seen.push(status));
    await program.start();
    await program.pair("7KQ4-M9TX");
    await until(() => seen.some((status) => status.printers.length > 0));
    const everything = JSON.stringify(seen);
    for (const secret of [LOGIN.password, LOGIN.email, LOGIN.publishableKey, LOGIN.supabaseUrl]) expect(everything).not.toContain(secret);
  });

  it("starts printing the queue once running, only on printers Windows says are ready, and stops it when removed", async () => {
    await saveLogin(loginFile, LOGIN, cipher);
    const queues: { deps: Parameters<NonNullable<AgentDeps["makeQueue"]>>[0]; stopped: boolean }[] = [];
    const program = makeAgent({
      connect: fakeDatabase().connect,
      makeQueue: (deps) => {
        const queue = { deps, stopped: false };
        queues.push(queue);
        return { start: async () => undefined, stop: () => void (queue.stopped = true), check: async () => undefined };
      },
    });
    await program.start();
    await until(() => queues.length > 0);

    const { deps } = queues[0]!;
    expect(deps.windowsReady("HP Laser")).toBe(true);
    expect(deps.windowsReady("Microsoft Print to PDF")).toBe(false);
    expect(deps.windowsReady("Not in Windows")).toBe(false);
    expect(deps.isPackaged).toBe(false);

    deps.onActivity([{ state: "printing", printer: "HP Laser", orderNumber: 1042 }], null);
    expect(program.getStatus().printing).toBe("Printing order #1042 on HP Laser…");
    deps.onActivity([{ state: "waiting-to-send", count: 2 }], { orderNumber: 1042, result: "printed" });
    expect(program.getStatus()).toMatchObject({
      printing: "2 results will be sent when the internet is back. Nothing more prints until then.",
      lastPrinted: "Last: order #1042 printed.",
    });
    deps.onActivity(
      [
        { state: "printing", printer: "HP Laser", orderNumber: 1042 },
        { state: "downloading", printer: "Epson Colour", orderNumber: 1043 },
      ],
      null,
    );
    expect(program.getStatus().printing).toBe("Printing order #1042 on HP Laser… Getting order #1043 ready for Epson Colour…");
    deps.onActivity([], null);
    expect(program.getStatus().printing).toBe("Waiting for orders.");

    deps.onRemoved();
    await until(() => program.getStatus().stage === "needs-pairing");
    expect(queues[0]!.stopped).toBe(true);
  });

  it("refuses to start without a safe website address", async () => {
    const program = makeAgent({ connect: fakeDatabase().connect, site: { ok: false, error: "No website address." } });
    await program.start();
    expect(program.getStatus()).toMatchObject({ stage: "stopped", message: "No website address." });
  });

  it("keeps the saved login file encrypted", async () => {
    const program = makeAgent({ connect: fakeDatabase().connect });
    await program.start();
    await program.pair("7KQ4-M9TX");
    expect((await readFile(loginFile)).toString()).not.toContain(LOGIN.password);
  });
});
