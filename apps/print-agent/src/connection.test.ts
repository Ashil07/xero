import { describe, expect, it } from "vitest";
import { toJob, type JobRow } from "./connection.ts";

const row = (settings: unknown): JobRow => ({
  id: "j",
  order_id: "o",
  sheets: [1, 2, 3, 4, 5, 6],
  needs_colour: false,
  needs_double_sided: true,
  orders: { order_number: 1042, sheet_count: 6, settings, colour_sheets: [2] },
});

describe("reading a job from the database", () => {
  it("takes the number of copies from the order's settings", () => {
    expect(toJob(row({ copies: 2, sides: "double" }))).toEqual({
      id: "j",
      orderId: "o",
      orderNumber: 1042,
      sheets: [1, 2, 3, 4, 5, 6],
      sheetCount: 6,
      copies: 2,
      colour: false,
      colourSheets: [2],
      doubleSided: true,
    });
  });

  it("passes on a missing number of copies as 0, so the job is refused instead of guessed", () => {
    expect(toJob(row(null)).copies).toBe(0);
    expect(toJob(row({ copies: "2" })).copies).toBe(0);
  });
});
