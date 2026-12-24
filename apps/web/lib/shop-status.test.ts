import { expect, test } from "vitest";
import { cashProblem, shopStatus } from "./shop-status";

const now = new Date("2026-12-21T12:00:00+05:30");
const seen = (secondsAgo: number) => new Date(now.getTime() - secondsAgo * 1000).toISOString();

test("the shop is offline after 3 minutes without a sign of life", () => {
  expect(shopStatus({}, seen(0), now).online).toBe(true);
  expect(shopStatus({}, seen(179), now).online).toBe(true);
  expect(shopStatus({}, seen(180), now).online).toBe(false);
  expect(shopStatus({}, null, now).online).toBe(false);
});

test("open and online are separate", () => {
  expect(shopStatus({ mon: ["09:00", "21:00"] }, null, now)).toEqual({
    open: true,
    hoursLabel: "Open until 9:00 pm",
    online: false,
  });
});

test("cash needs an open shop that takes cash, but not its computer", () => {
  expect(cashProblem({ open: true, enabled: true, paused: false })).toBeNull();
  expect(cashProblem({ open: false, enabled: true, paused: false })).toContain("closed");
  expect(cashProblem({ open: true, enabled: false, paused: false })).toContain("does not take cash");
  expect(cashProblem({ open: true, enabled: true, paused: true })).toContain("paused");
});
