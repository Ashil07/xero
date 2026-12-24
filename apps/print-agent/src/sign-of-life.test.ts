import { describe, expect, it } from "vitest";
import { EVERY_MS, pulseFrom, RETRY_MS, startSignOfLife, type LifeStatus, type Pulse } from "./sign-of-life.ts";

/** Pretend clock: runs timers only when told to. */
function fakeTimers() {
  let now = Date.parse("2026-12-24T10:00:00Z");
  let next: { run: () => void; at: number } | null = null;
  return {
    timers: {
      set: (run: () => void, ms: number) => (next = { run, at: now + ms }),
      clear: () => (next = null),
      now: () => new Date(now),
    },
    waitingMs: () => (next ? next.at - now : null),
    async fire() {
      const due = next!;
      next = null;
      now = due.at;
      due.run();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

async function run(pulses: Pulse[]) {
  const clock = fakeTimers();
  const seen: LifeStatus[] = [];
  const waits: (number | null)[] = [];
  let sent = 0;
  const stop = startSignOfLife(async () => pulses[sent++] ?? "ok", (status) => seen.push(status), clock.timers);
  await new Promise((resolve) => setTimeout(resolve, 0));
  waits.push(clock.waitingMs());
  for (let i = 1; i < pulses.length; i++) {
    await clock.fire();
    waits.push(clock.waitingMs());
  }
  return { seen, waits, sent: () => sent, stop, clock };
}

describe("the sign of life", () => {
  it("is sent at once, then every minute", async () => {
    const { seen, waits } = await run(["ok", "ok", "ok"]);
    expect(seen.map((status) => status.state)).toEqual(["starting", "online", "online", "online"]);
    expect(waits).toEqual([EVERY_MS, EVERY_MS, EVERY_MS]);
  });

  it("says no internet and tries again sooner, then recovers", async () => {
    const { seen, waits } = await run(["ok", "no-internet", "no-internet", "ok"]);
    expect(seen.map((status) => status.state)).toEqual(["starting", "online", "no-internet", "no-internet", "online"]);
    expect(waits).toEqual([EVERY_MS, RETRY_MS, RETRY_MS, EVERY_MS]);
    // While offline it still shows when the last one got through.
    expect(seen[2]).toEqual({ state: "no-internet", lastSentAt: (seen[1] as { lastSentAt: Date }).lastSentAt });
  });

  it("stops for good when the owner removed the PC", async () => {
    const { seen, waits } = await run(["ok", "removed"]);
    expect(seen.at(-1)).toEqual({ state: "removed" });
    expect(waits.at(-1)).toBeNull();
  });

  it("treats a crash while sending as no internet, not as removed", async () => {
    const clock = fakeTimers();
    const seen: LifeStatus[] = [];
    startSignOfLife(async () => Promise.reject(new Error("socket hang up")), (status) => seen.push(status), clock.timers);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen.at(-1)).toEqual({ state: "no-internet", lastSentAt: null });
  });

  it("sends nothing more once stopped", async () => {
    const { stop, clock } = await run(["ok"]);
    stop();
    expect(clock.waitingMs()).toBeNull();
  });
});

describe("reading the database's answer", () => {
  it("knows a removed PC from a passing problem", () => {
    expect(pulseFrom(null)).toBe("ok");
    expect(pulseFrom({ code: "P0002" })).toBe("removed");
    expect(pulseFrom({ code: "" })).toBe("no-internet");
    expect(pulseFrom({ code: "PGRST301" })).toBe("no-internet");
  });
});
