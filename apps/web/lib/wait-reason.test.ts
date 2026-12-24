import { describe, expect, it } from "vitest";
import { waitReason, type ShopDevice, type ShopPrinter } from "./wait-reason";

const now = new Date("2026-12-24T10:00:00Z");
const online = new Date(now.getTime() - 30_000).toISOString();
const offline = new Date(now.getTime() - 10 * 60_000).toISOString();

const devices: ShopDevice[] = [
  { id: "sample", name: "Sample PC", lastSeenAt: offline, removed: false },
  { id: "laptop", name: "Counter PC", lastSeenAt: online, removed: false },
];
const printer = (id: string, deviceId: string, change: Partial<ShopPrinter> = {}): ShopPrinter => ({
  id,
  name: id,
  deviceId,
  enabled: true,
  paused: false,
  busyUntil: null,
  bw: true,
  colour: false,
  doubleSided: false,
  problem: null,
  ...change,
});
const job = (printerId: string | null, change = {}) => ({ printerId, colour: false, doubleSided: false, attempts: 0, ...change });

describe("why an order is waiting", () => {
  it("waits for its own printer when that one can print", () => {
    expect(waitReason(job("HP"), [printer("HP", "laptop")], devices, now)).toBe("Waiting for HP.");
  });

  it("says when its printer is paused, busy or has a problem", () => {
    expect(waitReason(job("HP"), [printer("HP", "laptop", { paused: true })], devices, now)).toBe("HP is paused.");
    expect(waitReason(job("HP"), [printer("HP", "laptop", { busyUntil: "2026-12-24T10:10:00Z" })], devices, now)).toBe("HP is busy until 3:40 pm.");
    expect(waitReason(job("HP"), [printer("HP", "laptop", { problem: "no_paper" })], devices, now)).toBe("HP: Out of paper. Add A4 paper.");
  });

  it("says the PC is offline and where it will print instead", () => {
    const printers = [printer("Fake black and white", "sample"), printer("Test Shop Printer", "laptop")];
    expect(waitReason(job("Fake black and white"), printers, devices, now)).toBe("Sample PC is offline. It will print on Test Shop Printer instead.");
  });

  it("says what to do when no other printer can take it", () => {
    const printers = [printer("Fake black and white", "sample"), printer("Test Shop Printer", "laptop", { enabled: false })];
    expect(waitReason(job("Fake black and white"), printers, devices, now)).toBe(
      "Sample PC is offline. No switched-on printer that can print black and white is online. Switch one on in PC and printers, and keep the print program open.",
    );
  });

  it("does not offer a printer that does not suit the job", () => {
    const printers = [printer("Fake colour", "sample", { colour: true }), printer("Mono", "laptop")];
    expect(waitReason(job("Fake colour", { colour: true }), printers, devices, now)).toContain("No switched-on printer that can print colour is online.");
    const oneSide = [printer("Old", "sample", { doubleSided: true }), printer("Mono", "laptop")];
    expect(waitReason(job("Old", { doubleSided: true }), oneSide, devices, now)).toContain("black and white on both sides");
  });

  it("says when its printer is switched off or its PC removed", () => {
    expect(waitReason(job("HP"), [printer("HP", "laptop", { enabled: false })], devices, now)).toMatch(/^HP is switched off\./);
    const removed = [{ ...devices[1]!, removed: true }];
    expect(waitReason(job("HP"), [printer("HP", "laptop")], removed, now)).toMatch(/^The PC with HP was removed\./);
  });

  it("a reprint waits for its own printer, like the database", () => {
    const printers = [printer("Fake black and white", "sample"), printer("Test Shop Printer", "laptop")];
    expect(waitReason(job("Fake black and white", { attempts: 1 }), printers, devices, now)).toBe(
      "Sample PC is offline. It is a reprint, so it waits for Fake black and white.",
    );
  });

  it("a job with no printer yet", () => {
    expect(waitReason(job(null), [printer("HP", "laptop")], devices, now)).toBe("No printer has been chosen for it yet. It will print on HP.");
  });
});
