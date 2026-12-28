import { rupees } from "@/lib/money";
import { groupRefunds, refundAdvice } from "@/lib/refunds";
import type { dueRefunds } from "./dashboard-data";
import { RefundButton } from "./refund-button";

type Refund = Awaited<ReturnType<typeof dueRefunds>>[number];

/** Money to give back: what to hand over now, then the online refunds, folded together by what holds them up. */
export function RefundList({ refunds, isOwner }: { refunds: Refund[]; isOwner: boolean }) {
  const { byHand, online } = groupRefunds(refunds, isOwner);
  return (
    <section aria-label="Money to give back">
      <h2 className="text-xl font-bold">Money to give back</h2>
      {byHand.length > 0 && (
        <ul className="mt-1 divide-y divide-rule" aria-label="Money to give back">
          {byHand.map((refund) => (
            <li key={refund.id} aria-label={`Refund for order ${refund.orderNumber}`} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
              <div>
                <p className="flex flex-wrap items-baseline gap-x-3">
                  <span className="text-2xl leading-tight font-bold tracking-wide">{refund.pickupCode}</span>
                  <span className="text-lg font-bold">
                    {rupees(refund.amountPaise)} {refund.provider === "cash" ? "in cash" : "paid online"}
                  </span>
                </p>
                <p className="text-sm">{refundAdvice(refund)}</p>
                <p className="text-sm text-quiet">Order {refund.orderNumber}</p>
              </div>
              <RefundButton paymentId={refund.id} amount={rupees(refund.amountPaise)} />
            </li>
          ))}
        </ul>
      )}
      {online.map((group) => (
        <details key={group.advice} className="mt-3">
          <summary className={`cursor-pointer font-semibold ${group.stuck ? "text-warn" : ""}`}>
            {group.refunds.length === 1 ? "1 online refund is" : `${group.refunds.length} online refunds are`} {group.stuck ? "stuck" : "on the way"} (
            {rupees(group.refunds.reduce((sum, refund) => sum + refund.amountPaise, 0))})
          </summary>
          <p className="mt-1">{group.advice}</p>
          <ul className="mt-1 text-sm">
            {group.refunds.map((refund) => (
              <li key={refund.id} aria-label={`Refund for order ${refund.orderNumber}`}>
                <span className="font-bold">{refund.pickupCode}</span> {rupees(refund.amountPaise)}, order {refund.orderNumber}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </section>
  );
}
