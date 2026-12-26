import { describe, expect, it } from "vitest";
import type { OrderSettings } from "@print-shop/shared";
import { orderDetails, orderPageCount } from "./order-details";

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

describe("one line about an order", () => {
  it("shows pages, copies, sides, colour, amount and cash", () => {
    expect(orderDetails({ settings: settings({ copies: 2, sides: "double" }), pageCount: 3, sheetCount: 4, colourSheets: [], totalPaise: 2400, paymentMethod: "cash" })).toBe(
      "3 pages · 2 copies · both sides · black and white · ₹24 · cash",
    );
  });

  it("counts only the chosen pages, and says when it is paid online", () => {
    expect(orderDetails({ settings: settings({ pageRange: "1-2" }), pageCount: 5, sheetCount: 2, colourSheets: [], totalPaise: 400, paymentMethod: "online" })).toBe(
      "2 pages · 1 copy · one side · black and white · ₹4 · paid online",
    );
  });

  it("says how much is in colour", () => {
    const base = { settings: settings(), pageCount: 4, sheetCount: 4, totalPaise: 100, paymentMethod: "online" };
    expect(orderDetails({ ...base, colourSheets: [1, 2, 3, 4] })).toContain(" · colour · ");
    expect(orderDetails({ ...base, colourSheets: [2] })).toContain(" · colour on 1 of 4 sheets · ");
  });

  it("still works for an order with no pages known", () => {
    expect(orderDetails({ settings: null, pageCount: 0, sheetCount: 1, colourSheets: [], totalPaise: 0, paymentMethod: "cash" })).toBe(
      "1 copy · one side · black and white · ₹0 · cash",
    );
  });
});

describe("pages in the order's files", () => {
  const paid = "2026-12-24T10:00:00Z";
  it("counts files still there, and files the cleanup deleted after payment", () => {
    expect(orderPageCount([{ page_count: 3, deleted_at: null }], paid)).toBe(3);
    expect(orderPageCount([{ page_count: 3, deleted_at: "2026-12-25T18:00:00Z" }], paid)).toBe(3);
  });

  it("leaves out a file the customer removed before paying", () => {
    expect(orderPageCount([{ page_count: 3, deleted_at: "2026-12-24T09:59:00Z" }, { page_count: 2, deleted_at: null }], paid)).toBe(2);
    expect(orderPageCount([{ page_count: 3, deleted_at: "2026-12-24T09:59:00Z" }], null)).toBe(0);
  });
});
