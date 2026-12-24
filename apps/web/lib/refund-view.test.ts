import { expect, test } from "vitest";
import { refundMessage, refundView, type RefundRow } from "./refund-view";

const online: RefundRow = { provider: "razorpay", status: "refund_due", amount_paise: 600, provider_refund_id: null, refund_problem: null };

test("a good payment shows no refund", () => {
  expect(refundView([])).toBeNull();
  expect(refundView([{ ...online, status: "paid" }, { ...online, status: "created" }])).toBeNull();
});

test("a refund is sent only when Razorpay has sent it", () => {
  expect(refundView([online])).toEqual({ state: "coming", amountPaise: 600, reference: null });
  expect(refundView([{ ...online, refund_problem: "low_balance" }])?.state).toBe("coming");
  expect(refundView([{ ...online, provider_refund_id: "rfnd_1" }])?.state).toBe("coming");
  expect(refundView([{ ...online, status: "refunded", provider_refund_id: "rfnd_1" }])).toEqual({ state: "sent", amountPaise: 600, reference: "rfnd_1" });
});

test("cash, and refunds that Razorpay cannot send, come from the shop", () => {
  const cash = { ...online, provider: "cash" };
  expect(refundView([cash])?.state).toBe("shop");
  expect(refundView([{ ...online, provider_refund_id: "rfnd_1", refund_problem: "failed" }])?.state).toBe("shop");
  expect(refundView([{ ...cash, status: "refunded" }])?.state).toBe("given");
});

test("with two refunds, the one that needs the customer comes first", () => {
  const sent = { ...online, status: "refunded", provider_refund_id: "rfnd_1" };
  const failed = { ...online, amount_paise: 100, provider_refund_id: "rfnd_2", refund_problem: "failed" };
  expect(refundView([sent, failed])).toMatchObject({ state: "shop", amountPaise: 100 });
});

test("the counter is asked for only when the shop has the money", () => {
  const words = (state: "coming" | "sent" | "shop" | "given") => Object.values(refundMessage({ state, amountPaise: 600, reference: null }, "K7P4")).join(" ");
  expect(words("shop")).toContain("K7P4");
  expect(words("coming")).not.toContain("counter");
  expect(words("sent")).toContain("12 working days");
});
