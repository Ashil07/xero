import type { OrderStage } from "@print-shop/shared";
import { rupees } from "./money";
import type { RefundView } from "./refund-view";

/** What the status page gets from the server. */
export type OrderView = {
  shop: { name: string; slug: string };
  stage: OrderStage;
  pickupCode: string;
  totalPaise: number;
  sheetCount: number;
  cash: boolean;
  paid: boolean;
  /** Null if no time is running, or if it is over. */
  minutesLeft: number | null;
  /** Null if no money goes back. */
  refund: RefundView | null;
  /** Null if there is nothing to wait for, or the printer is not working now. */
  waitMinutes: number | null;
};

export type OrderMessage = { title: string; text: string; tone: "normal" | "good" | "bad" };

/** Nothing changes after these, and the pickup code no longer works. */
export const isFinished = (stage: OrderStage) => stage === "collected" || stage === "cancelled" || stage === "expired";

/** Nothing on the page will change any more: the order is over, and so is its money. */
export function isSettled(order: OrderView): boolean {
  if (!isFinished(order.stage)) return false;
  if (order.refund) return order.refund.state === "sent" || order.refund.state === "given";
  // A bank can still confirm a payment after the time is over. Then it goes back, and the customer must see that.
  return order.cash || order.paid || order.stage !== "expired";
}

/** Tells the customer where the order is, and always what to do next. */
export function orderMessage(order: OrderView): OrderMessage {
  const { stage, paid, minutesLeft } = order;
  const total = rupees(order.totalPaise);
  const say = (title: string, text: string, tone: OrderMessage["tone"] = "normal") => ({ title, text, tone });
  switch (stage) {
    case "uploaded":
    case "awaiting_payment":
      if (!minutesLeft) return say("Checking your payment", "The time to pay is over. If you have paid, stay on this page. It updates by itself.");
      return say(
        `Pay ${total} to start printing`,
        `Pay within ${plural(minutesLeft, "minute")}, or the order is dropped. If you have already paid, stay on this page. It updates by itself.`,
      );
    case "awaiting_approval":
      if (paid) return say("The shop is checking your order", "You have paid. Printing starts when the shop accepts it.");
      return say(
        `Pay ${total} at the counter`,
        `Show this code. Printing starts once the shop has your cash.${minutesLeft ? ` Pay within ${plural(minutesLeft, "minute")}, or the order is dropped.` : ""}`,
      );
    case "scheduled":
      return say("Tell the counter you are here", "Show this code. Your papers print once the shop knows you are here, so they do not get mixed up with others.");
    case "queued":
      return say("In the queue", `Your order prints by itself. ${waitText(order)}`);
    case "printing":
      return say("Printing now", waitText(order));
    case "printed":
      return say("Ready to collect", "Show this code at the counter and collect your papers.", "good");
    case "failed":
      return say("The printer had a problem", "Show this code at the counter. The shop will print it again, and you do not pay again.", "bad");
    case "unsure":
      return say("The shop is checking your papers", "The shop's computer stopped while printing. Show this code at the counter. You do not pay again.", "bad");
    case "collected":
      return say("Collected", "This order is finished.", "good");
    case "cancelled":
      if (!paid) return say("The shop cancelled this order", "You have not paid anything. Ask at the counter, or order again.", "bad");
      return say("The shop cancelled this order", "Nothing more will be printed, and you get your money back.", "bad");
    case "expired":
      if (!paid && order.refund) return say("Your payment came too late", "The order had already timed out, so nothing was printed. You get your money back.", "bad");
      if (!paid) return say("This order timed out", "It was not paid in time, and nothing was printed. If you still need it, order again.", "bad");
      return say("This order was closed", "The papers were not collected in time. Ask at the counter.", "bad");
  }
}

export function waitText({ waitMinutes }: { waitMinutes: number | null }, unpaid = false): string {
  if (waitMinutes === null) return "The shop's printer is not ready right now, so this may take longer.";
  const minutes = `about ${plural(waitMinutes, "minute")}`;
  return unpaid ? `Ready ${minutes} after you pay.` : `Ready in ${minutes}.`;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
