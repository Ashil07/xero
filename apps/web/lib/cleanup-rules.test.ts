import { describe, expect, it } from "vitest";
import { cleanupAction, closingTimeNextDay, type CleanupOrder } from "./cleanup-rules";

// Thursday 24 Dec 2026, 3 pm in India.
const THURSDAY_3PM = new Date("2026-12-24T09:30:00Z");
const hours = { mon: ["09:00", "21:00"], tue: ["09:00", "21:00"], wed: ["09:00", "21:00"], thu: ["09:00", "21:00"], fri: ["09:00", "22:30"], sat: ["10:00", "02:00"] };

describe("closing time the next day", () => {
  it("is the next day's closing time, in India", () => {
    // Friday 25 Dec, 10:30 pm in India is 17:00 UTC.
    expect(closingTimeNextDay(hours, THURSDAY_3PM).toISOString()).toBe("2026-12-25T17:00:00.000Z");
  });

  it("counts the day in India, not in UTC", () => {
    // Thursday 11:30 pm in India is already Thursday 18:00 UTC. The next day is still Friday.
    expect(closingTimeNextDay(hours, new Date("2026-12-24T18:00:00Z")).toISOString()).toBe("2026-12-25T17:00:00.000Z");
    // Friday 00:30 in India (Thursday 19:00 UTC): the next day is Saturday.
    expect(closingTimeNextDay(hours, new Date("2026-12-24T19:00:00Z")).toISOString()).toBe("2026-12-26T20:30:00.000Z");
  });

  it("a shop that closes after midnight closes early the morning after", () => {
    // Saturday opens 10:00 and closes 02:00, which is Sunday 2 am in India: Saturday 20:30 UTC.
    expect(closingTimeNextDay(hours, new Date("2026-12-25T09:30:00Z")).toISOString()).toBe("2026-12-26T20:30:00.000Z");
  });

  it("a day the shop is closed ends at midnight", () => {
    // Saturday 3 pm: Sunday is closed, so the end of Sunday in India.
    expect(closingTimeNextDay(hours, new Date("2026-12-26T09:30:00Z")).toISOString()).toBe("2026-12-27T18:29:59.000Z");
    expect(closingTimeNextDay({}, THURSDAY_3PM).toISOString()).toBe("2026-12-25T18:29:59.000Z");
    expect(closingTimeNextDay(null, THURSDAY_3PM).toISOString()).toBe("2026-12-25T18:29:59.000Z");
  });
});

const order = (change: Partial<CleanupOrder>): CleanupOrder => ({
  stage: "queued",
  paidAt: null,
  printedAt: null,
  everSent: false,
  hasFiles: true,
  ...change,
});
const SATURDAY = new Date("2026-12-26T06:00:00Z");

describe("what the cleanup does", () => {
  it("deletes the files of collected, cancelled and expired orders at once", () => {
    for (const stage of ["collected", "cancelled", "expired"]) expect(cleanupAction(order({ stage }), hours, THURSDAY_3PM)).toBe("delete-files");
    expect(cleanupAction(order({ stage: "collected", hasFiles: false }), hours, THURSDAY_3PM)).toBe("none");
  });

  it("ends a printed order that was not collected at closing time the next day", () => {
    const printed = order({ stage: "printed", printedAt: THURSDAY_3PM.toISOString(), everSent: true });
    expect(cleanupAction(printed, hours, new Date("2026-12-25T16:59:00Z"))).toBe("none");
    expect(cleanupAction(printed, hours, new Date("2026-12-25T17:01:00Z"))).toBe("expire");
  });

  it("gives the money back for a paid order never sent to a printer, at closing time the next day", () => {
    const paid = { paidAt: THURSDAY_3PM.toISOString() };
    expect(cleanupAction(order({ stage: "queued", ...paid }), hours, THURSDAY_3PM)).toBe("none");
    expect(cleanupAction(order({ stage: "queued", ...paid }), hours, SATURDAY)).toBe("cancel");
    expect(cleanupAction(order({ stage: "awaiting_approval", ...paid }), hours, SATURDAY)).toBe("cancel");
    expect(cleanupAction(order({ stage: "scheduled", ...paid }), hours, SATURDAY)).toBe("expire");
  });

  it("never ends an order that was sent to a printer, or is printing", () => {
    const paid = { paidAt: THURSDAY_3PM.toISOString() };
    expect(cleanupAction(order({ stage: "queued", everSent: true, ...paid }), hours, SATURDAY)).toBe("none");
    expect(cleanupAction(order({ stage: "printing", everSent: true, ...paid }), hours, SATURDAY)).toBe("none");
  });

  it("deletes the files of a failed or unsure order at closing time the next day, but never ends the order", () => {
    for (const stage of ["failed", "unsure"]) {
      const stuck = order({ stage, everSent: true, paidAt: THURSDAY_3PM.toISOString(), stuckAt: THURSDAY_3PM.toISOString() });
      expect(cleanupAction(stuck, hours, new Date("2026-12-25T16:59:00Z"))).toBe("none");
      // Only the files: "delete-files" never moves the order, so it stays on the dashboard.
      expect(cleanupAction(stuck, hours, new Date("2026-12-25T17:01:00Z"))).toBe("delete-files");
      expect(cleanupAction({ ...stuck, hasFiles: false }, hours, SATURDAY)).toBe("none");
    }
  });

  it("leaves unpaid orders to the payment check, which ends them after 15 minutes or 1 hour", () => {
    expect(cleanupAction(order({ stage: "awaiting_approval" }), hours, SATURDAY)).toBe("none");
    expect(cleanupAction(order({ stage: "uploaded" }), hours, SATURDAY)).toBe("none");
  });
});
