import { ORDER_STAGES } from "@print-shop/shared";
import { expect, test } from "vitest";
import { orderMessage, type OrderView } from "./order-view";

const order: OrderView = {
  shop: { name: "Shop", slug: "shop" },
  stage: "awaiting_approval",
  pickupCode: "K7P4",
  totalPaise: 750,
  sheetCount: 3,
  cash: true,
  paid: false,
  minutesLeft: 15,
  refund: false,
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

test("a cancelled order says where the money is", () => {
  expect(text({ stage: "cancelled" })).toContain("not paid anything");
  expect(text({ stage: "cancelled", paid: true })).toContain("Ask at the counter for your ₹7.50 back");
  expect(text({ stage: "cancelled", paid: true, cash: false })).toContain("being returned");
});

test("the wait is a guess, and there is none while the printer is not working", () => {
  expect(text({ stage: "queued" })).toContain("about 1 minute.");
  expect(text({ stage: "queued", waitMinutes: null })).toContain("not ready right now");
});

test("an online order says how long there is to pay, and what happens to a late payment", () => {
  const online = { stage: "awaiting_payment", cash: false } as const;
  expect(text(online)).toContain("Pay within 15 minutes");
  expect(text({ ...online, minutesLeft: null })).toContain("Checking your payment");
  expect(text({ stage: "expired", cash: false, refund: true })).toContain("₹7.50 will be returned");
});
