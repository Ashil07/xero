import { expect, test } from "vitest";
import { shopHours } from "./opening-hours";

/** 2026-12-21 is a Monday. Times are Indian time. */
const at = (day: number, time: string) => new Date(`2026-12-${20 + day}T${time}:00+05:30`);
const everyDay = (opens: string, closes: string) =>
  Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, [opens, closes]]));

test("open from the opening minute until the closing minute, in Indian time", () => {
  const hours = everyDay("09:00", "21:00");
  expect(shopHours(hours, at(1, "08:59"))).toEqual({ open: false, label: "Closed. Opens today at 9:00 am" });
  expect(shopHours(hours, at(1, "09:00"))).toEqual({ open: true, label: "Open until 9:00 pm" });
  expect(shopHours(hours, at(1, "20:59")).open).toBe(true);
  expect(shopHours(hours, at(1, "21:00"))).toEqual({ open: false, label: "Closed. Opens tomorrow at 9:00 am" });
});

test("a missing day is closed, and the next opening can be days away", () => {
  const hours = { mon: ["09:00", "21:00"], thu: ["10:30", "18:00"] };
  expect(shopHours(hours, at(2, "12:00"))).toEqual({ open: false, label: "Closed. Opens on Thursday at 10:30 am" });
  expect(shopHours(hours, at(7, "12:00")).label).toBe("Closed. Opens tomorrow at 9:00 am");
  expect(shopHours({ mon: ["09:00", "21:00"] }, at(1, "22:00")).label).toBe("Closed. Opens on Monday at 9:00 am");
});

test("a shop can close after midnight, also from Sunday into Monday", () => {
  const hours = { fri: ["18:00", "02:00"], sun: ["18:00", "02:00"] };
  expect(shopHours(hours, at(5, "23:30"))).toEqual({ open: true, label: "Open until 2:00 am" });
  expect(shopHours(hours, at(6, "01:59")).open).toBe(true);
  expect(shopHours(hours, at(6, "02:00")).open).toBe(false);
  expect(shopHours(hours, at(1, "01:00")).open).toBe(true);
});

test("a shop that never closes has no closing time", () => {
  expect(shopHours(everyDay("00:00", "23:59"), at(3, "23:59"))).toEqual({ open: true, label: "Open 24 hours" });
  expect(shopHours({ mon: ["00:00", "23:59"], tue: ["00:00", "12:00"] }, at(1, "10:00")).label).toBe("Open until 12:00 pm");
});

test.each([null, {}, [], "always", { mon: ["9", "21:00"] }, { mon: ["09:00"] }, { mon: ["25:00", "26:00"] }, { mon: ["09:00", "09:00"] }])(
  "unreadable hours %j mean closed",
  (hours) => expect(shopHours(hours, at(1, "12:00"))).toEqual({ open: false, label: "Closed" }),
);
