import { expect, test } from "vitest";
import { nextRefundStep } from "./next-refund";
import type { ProviderRefund } from "./provider";

const refund = (id: string, amountPaise: number, state: ProviderRefund["state"]) => ({ id, amountPaise, state });

test("the whole payment goes back if nothing was returned yet", () => {
  expect(nextRefundStep(600, [])).toEqual({ do: "send", amountPaise: 600 });
});

test("a refund that exists is never sent again", () => {
  expect(nextRefundStep(600, [refund("a", 600, "pending")])).toEqual({ do: "save", state: "pending", refundId: "a" });
  expect(nextRefundStep(600, [refund("a", 600, "done")])).toEqual({ do: "save", state: "done", refundId: "a" });
  expect(nextRefundStep(600, [refund("a", 200, "done"), refund("b", 400, "pending")])).toEqual({ do: "save", state: "pending", refundId: "b" });
});

test("if the shop returned a part by hand, only the rest is sent", () => {
  expect(nextRefundStep(600, [refund("a", 200, "done")])).toEqual({ do: "send", amountPaise: 400 });
});

test("a failed refund is left to the shop, unless another one worked", () => {
  expect(nextRefundStep(600, [refund("a", 600, "failed")])).toEqual({ do: "save", state: "failed", refundId: "a" });
  expect(nextRefundStep(600, [refund("a", 600, "failed"), refund("b", 600, "done")])).toEqual({ do: "save", state: "done", refundId: "b" });
});
