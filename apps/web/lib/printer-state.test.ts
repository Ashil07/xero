import { describe, expect, it } from "vitest";
import { printerState, type PrinterNow } from "./printer-state";

const now = new Date("2026-12-24T10:00:00Z");
const ready: PrinterNow = { paused: false, busyUntil: null, problem: null, pcName: "Counter PC", pcLastSeenAt: new Date(now.getTime() - 30_000).toISOString() };

describe("what a printer is doing", () => {
  it("prints orders only when nothing stops it", () => {
    expect(printerState(ready, now)).toEqual({ text: "Printing orders", ready: true });
  });

  it("shows a pause in Windows, as the PC reported it", () => {
    expect(printerState({ ...ready, problem: "paused" }, now)).toEqual({ text: "Paused in Windows. Open Printers & scanners on the PC and resume it.", ready: false });
  });

  it("shows other problems Windows reports", () => {
    expect(printerState({ ...ready, problem: "no_paper" }, now).text).toBe("Out of paper. Add A4 paper.");
    expect(printerState({ ...ready, problem: "offline" }, now).ready).toBe(false);
  });

  it("says so when the PC is offline, because nothing prints then", () => {
    expect(printerState({ ...ready, pcLastSeenAt: new Date(now.getTime() - 10 * 60_000).toISOString() }, now)).toEqual({
      text: "Counter PC is offline, so nothing prints",
      ready: false,
    });
    expect(printerState({ ...ready, pcLastSeenAt: null }, now).ready).toBe(false);
  });

  it("paused or busy on the dashboard comes first", () => {
    expect(printerState({ ...ready, paused: true, problem: "paused" }, now).text).toBe("Paused here");
    expect(printerState({ ...ready, busyUntil: "2026-12-24T10:10:00Z" }, now).text).toBe("Busy until 3:40 pm");
  });
});
