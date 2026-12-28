import { describe, expect, it } from "vitest";
import { groupRefunds, mayMarkReturned, refundAdvice, refundQuestion } from "./refunds";

describe("money that must go back", () => {
  it("cash is given back by anyone at the shop", () => {
    expect(mayMarkReturned({ provider: "cash", problem: null }, false)).toBe(true);
    expect(refundAdvice({ provider: "cash", problem: null })).toContain("Give the cash back");
  });

  it("an online refund is marked by hand only by the owner, and only when Razorpay cannot send it", () => {
    expect(mayMarkReturned({ provider: "razorpay", problem: "failed" }, true)).toBe(true);
    expect(mayMarkReturned({ provider: "razorpay", problem: "failed" }, false)).toBe(false);
    for (const problem of [null, "low_balance", "no_account", "refused", "no_answer"]) {
      expect(mayMarkReturned({ provider: "razorpay", problem }, true)).toBe(false);
    }
  });

  it("says what to do for each problem", () => {
    expect(refundAdvice({ provider: "razorpay", problem: "low_balance" })).toContain("Add money to the Razorpay account");
    expect(refundAdvice({ provider: "razorpay", problem: "no_account" })).toContain("Enter them again");
    expect(refundAdvice({ provider: "razorpay", problem: "refused" })).toContain("keys belong to the account");
    expect(refundAdvice({ provider: "razorpay", problem: "no_answer" })).toContain("Nothing to do");
    expect(refundAdvice({ provider: "razorpay", problem: "failed" })).toContain("The owner returns the money");
    expect(refundAdvice({ provider: "razorpay", problem: null })).toContain("goes back through Razorpay");
  });

  it("lists cash one by one, and folds online refunds together by what holds them up, stuck ones first", () => {
    const cash = { provider: "cash", problem: null };
    const soon = { provider: "razorpay", problem: null };
    const noKeys = { provider: "razorpay", problem: "no_account" };
    const { byHand, online } = groupRefunds([soon, cash, noKeys, noKeys], true);
    expect(byHand).toEqual([cash]);
    expect(online.map((group) => [group.stuck, group.refunds.length])).toEqual([[true, 2], [false, 1]]);
  });

  it("a refund Razorpay cannot send is for the owner to give back, and stays in sight of staff", () => {
    const failed = { provider: "razorpay", problem: "failed" };
    expect(groupRefunds([failed], true).byHand).toEqual([failed]);
    const forStaff = groupRefunds([failed], false);
    expect(forStaff.byHand).toEqual([]);
    expect(forStaff.online).toEqual([{ advice: refundAdvice(failed), stuck: true, refunds: [failed] }]);
  });

  it("asks before giving money back, with cash from the counter and online through Razorpay", () => {
    const cash = refundQuestion({ cash: true, total: "₹24", number: 1042 });
    expect(cash).toBe("Give ₹24 back for order #1042? Hand the customer ₹24 in cash from the counter, then press Money given back.");
    expect(cash).not.toContain("Razorpay");
    expect(refundQuestion({ cash: false, total: "₹24", number: 1042 })).toContain("through Razorpay");
  });
});
