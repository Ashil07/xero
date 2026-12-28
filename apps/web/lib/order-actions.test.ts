import { describe, expect, it } from "vitest";
import { planSheets, type OrderSettings } from "@print-shop/shared";
import { actionsFor, readAction, sheetForSide, sidesPerCopy, underMore } from "./order-actions";

const settings = (change: Partial<OrderSettings> = {}): OrderSettings => ({
  pagesPerSide: 1,
  rotate: 0,
  pageRange: "",
  copies: 1,
  sides: "single",
  oneSidePages: [],
  colour: { mode: "bw" },
  marginCode: true,
  ...change,
});

describe("buttons for each stage", () => {
  it("cash waiting for approval can be approved or rejected", () => {
    expect(actionsFor("awaiting_approval")).toEqual(["approve", "reject"]);
  });

  it("a paid order that waits for the shop can be accepted or rejected, both in plain sight", () => {
    expect(actionsFor("scheduled", { owner: false, paid: true })).toEqual(["print-now", "reject"]);
    expect(underMore("reject", "scheduled")).toBe(false);
  });

  it("cancelling and giving money back are always under More, and reprinting only once it printed well", () => {
    const more = (stage: Parameters<typeof actionsFor>[0]) => actionsFor(stage, { owner: true, paid: true }).filter((action) => underMore(action, stage));
    expect(more("awaiting_approval")).toEqual([]);
    expect(more("queued")).toEqual(["cancel"]);
    expect(more("printed")).toEqual(["reprint", "refund"]);
    expect(more("failed")).toEqual(["cancel"]);
    expect(more("unsure")).toEqual([]);
  });

  it("a printing order has no buttons, so it is never interrupted", () => {
    expect(actionsFor("printing")).toEqual([]);
  });

  it("printed, failed and unsure orders can be printed again", () => {
    expect(actionsFor("printed")).toContain("reprint");
    expect(actionsFor("failed")).toEqual(["reprint", "cancel"]);
    expect(actionsFor("unsure")).toEqual(["mark-printed", "reprint"]);
  });

  it("only the owner may give money back for a printed, paid order", () => {
    expect(actionsFor("printed", { owner: true, paid: true })).toEqual(["reprint", "refund"]);
    expect(actionsFor("printed", { owner: false, paid: true })).toEqual(["reprint"]);
    expect(actionsFor("printed", { owner: true, paid: false })).toEqual(["reprint"]);
    expect(actionsFor("queued", { owner: true, paid: true })).toEqual(["cancel"]);
  });

  it("finished orders have none", () => {
    for (const stage of ["collected", "cancelled", "expired", "uploaded", "awaiting_payment"] as const) expect(actionsFor(stage)).toEqual([]);
  });
});

describe("reading what the page sends", () => {
  it("accepts an action, and a reprint from a copy and side", () => {
    expect(readAction({ action: "approve" })).toEqual({ ok: true, value: { action: "approve", copy: null, side: null, reason: null, code: null } });
    expect(readAction({ action: "reprint", copy: 2, side: 3 })).toEqual({ ok: true, value: { action: "reprint", copy: 2, side: 3, reason: null, code: null } });
    expect(readAction({ action: "refund", reason: " Pages were blank " })).toEqual({ ok: true, value: { action: "refund", copy: null, side: null, reason: "Pages were blank", code: null } });
  });

  it("collecting takes the customer's code", () => {
    expect(readAction({ action: "collect", code: "k7p4" })).toEqual({ ok: true, value: { action: "collect", copy: null, side: null, reason: null, code: "K7P4" } });
  });

  it("refuses anything else", () => {
    for (const body of [null, {}, { action: "delete" }, { action: "reprint", copy: 1 }, { action: "reprint", copy: 1.5, side: 2 }, { action: "cancel", side: 1, copy: 1 }, { action: "approve", reason: "x" }, { action: "refund", reason: "x".repeat(201) }, { action: "collect" }, { action: "collect", code: "nope" }, { action: "cancel", code: "K7P4" }]) {
      expect(readAction(body).ok).toBe(false);
    }
  });
});

describe("reprinting from one side", () => {
  it("one side: side n is sheet n of the copy", () => {
    const s = settings({ copies: 2 });
    const { sheetCount } = planSheets(s, 5);
    expect(sidesPerCopy(s, 5)).toBe(5);
    expect(sheetForSide(s, 5, sheetCount, 1, 3)).toEqual({ ok: true, sheet: 3 });
    // Copy 2, side 3 is sheet 8 of the whole order.
    expect(sheetForSide(s, 5, sheetCount, 2, 3)).toEqual({ ok: true, sheet: 8 });
  });

  it("both sides: a back side reprints its whole sheet", () => {
    const s = settings({ sides: "double" });
    const { sheetCount } = planSheets(s, 5);
    expect(sheetCount).toBe(3);
    expect(sheetForSide(s, 5, sheetCount, 1, 3)).toEqual({ ok: true, sheet: 2 });
    expect(sheetForSide(s, 5, sheetCount, 1, 4)).toEqual({ ok: true, sheet: 2 });
    expect(sheetForSide(s, 5, sheetCount, 1, 5)).toEqual({ ok: true, sheet: 3 });
  });

  it("a page printed alone, such as a cover, takes a sheet of its own", () => {
    const s = settings({ sides: "double", oneSidePages: [1] });
    const { sheetCount } = planSheets(s, 5);
    // Sheets: [1], [2, 3], [4, 5]. Side 2 of the code is page 2, on sheet 2.
    expect(sheetCount).toBe(3);
    expect(sheetForSide(s, 5, sheetCount, 1, 2)).toEqual({ ok: true, sheet: 2 });
    expect(sheetForSide(s, 5, sheetCount, 1, 4)).toEqual({ ok: true, sheet: 3 });
  });

  it("several pages on each side count as one side", () => {
    const s = settings({ pagesPerSide: 4 });
    expect(sidesPerCopy(s, 9)).toBe(3);
  });

  it("refuses a copy or side the order does not have", () => {
    const s = settings({ copies: 2 });
    const { sheetCount } = planSheets(s, 5);
    expect(sheetForSide(s, 5, sheetCount, 3, 1).ok).toBe(false);
    expect(sheetForSide(s, 5, sheetCount, 1, 6).ok).toBe(false);
    expect(sheetForSide(s, 5, sheetCount, 1, 0).ok).toBe(false);
  });

  it("refuses when the order's numbers do not match the layout, rather than guess", () => {
    expect(sheetForSide(settings(), 5, 4, 1, 1).ok).toBe(false);
  });
});
