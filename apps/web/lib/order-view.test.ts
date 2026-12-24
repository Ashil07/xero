import { ORDER_STAGES } from "@print-shop/shared";
import { expect, test } from "vitest";
import { isSettled, orderMessage, type OrderView } from "./order-view";

const order: OrderView = {
  shop: { name: "Shop", slug: "shop" },
  stage: "awaiting_approval",
  pickupCode: "K7P4",
  totalPaise: 750,
  sheetCount: 3,
  cash: true,
  paid: false,
  minutesLeft: 15,
  refund: null,
  waitMinutes: 1,
};
const text = (changes: Partial<OrderView>) => Object.values(orderMessage({ ...order, ...changes })).join(" ");

test("every stage says something, and the next step", () => {
  for (const stage of ORDER_STAGES) for (const paid of [true, false]) expect(text({ stage, paid }).length).toBeGreaterThan(30);
});

test("only an unpaid order is asked to pay", () => {
  expect(text({})).toContain("Pay ₹7.50 at the counter");
  expect(text({})).toContain("within 15 minutes");
  expect(text({ paid: true, cash: false })).not.toContain("at the counter");
});

const refund = { state: "coming", amountPaise: 750, reference: null } as const;

test("a cancelled order says whether money comes back", () => {
  expect(text({ stage: "cancelled" })).toContain("not paid anything");
  expect(text({ stage: "cancelled", paid: true, refund })).toContain("get your money back");
});

test("the wait is a guess, and there is none while the printer is not working", () => {
  expect(text({ stage: "queued" })).toContain("about 1 minute.");
  expect(text({ stage: "queued", waitMinutes: null })).toContain("not ready right now");
});

test("an online order says how long there is to pay, and what happens to a late payment", () => {
  const online = { stage: "awaiting_payment", cash: false } as const;
  expect(text(online)).toContain("Pay within 15 minutes");
  expect(text({ ...online, minutesLeft: null })).toContain("Checking your payment");
  expect(text({ stage: "expired", cash: false, refund })).toContain("came too late");
});

test("the page keeps looking until the money is settled too", () => {
  const settled = (changes: Partial<OrderView>) => isSettled({ ...order, ...changes });
  expect(settled({ stage: "printed", paid: true })).toBe(false);
  expect(settled({ stage: "collected", paid: true })).toBe(true);
  expect(settled({ stage: "expired" })).toBe(true); // Cash that was never paid.
  expect(settled({ stage: "expired", cash: false })).toBe(false); // The bank may still confirm a payment.
  expect(settled({ stage: "expired", cash: false, refund })).toBe(false);
  expect(settled({ stage: "expired", cash: false, refund: { ...refund, state: "sent" } })).toBe(true);
});
