"use client";

import { rupees } from "@/lib/money";
import { isFinished, orderMessage, waitText } from "@/lib/order-view";
import { refundMessage } from "@/lib/refund-view";
import { PayNow } from "./pay-now";
import { useOrder } from "./use-order";

const TONES = { normal: "", good: "text-good", bad: "text-bad" };

export function OrderStatus() {
  const { token, order, fresh, checkPayment } = useOrder();
  const offline = !fresh && (
    <p role="status" className="border-b border-rule bg-desk px-5 py-3 font-medium text-warn">
      No connection. This page updates by itself when it is back.
    </p>
  );

  if (order === null) {
    return (
      <>
        {offline}
        <p className="px-5 py-10 text-quiet">Opening your order…</p>
      </>
    );
  }
  if (order === "missing") {
    return (
      <section className="px-5 py-10">
        <h1 className="text-2xl font-bold">This order was not found</h1>
        <p className="mt-2">The link may not be complete. Scan the shop&apos;s QR code again, or ask at the counter.</p>
      </section>
    );
  }

  const { title, text, tone } = orderMessage(order);
  const finished = isFinished(order.stage);
  const cashToPay = order.stage === "awaiting_approval" && !order.paid;
  const onlineToPay = order.stage === "awaiting_payment";
  const refund = order.refund && refundMessage(order.refund, order.pickupCode);
  return (
    <>
      <header className="bg-board px-5 pt-10 pb-6 text-white">
        <p className="text-xl font-bold text-balance break-words">{order.shop.name}</p>
      </header>
      {offline}
      {!finished && !onlineToPay && (
        <section aria-label="Pickup code" className="bg-desk px-5 py-8 text-center">
          <p className="font-medium text-quiet">Your pickup code</p>
          <p className="mt-1 text-7xl font-bold tracking-wider">{order.pickupCode}</p>
        </section>
      )}
      <section aria-live="polite" className="border-t border-rule px-5 py-6">
        <h1 className={`text-2xl font-bold ${TONES[tone]}`}>{title}</h1>
        <p className="mt-2">{text}</p>
        {onlineToPay && order.minutesLeft && token && <PayNow token={token} onClosed={checkPayment} />}
        {cashToPay && <p className="mt-2 text-quiet">{waitText(order, true)}</p>}
      </section>
      {refund && (
        <section aria-label="Refund" aria-live="polite" className="border-t border-rule bg-desk px-5 py-6">
          <h2 className="text-xl font-bold">{refund.title}</h2>
          <p className="mt-2">{refund.text}</p>
          {order.refund?.reference && <p className="mt-2 font-semibold break-all">{order.refund.reference}</p>}
        </section>
      )}
      <dl className="grid grid-cols-2 gap-y-1 border-t border-rule px-5 py-5 tabular-nums">
        <dt className="text-quiet">Total</dt>
        <dd className="text-right font-semibold">{rupees(order.totalPaise)}</dd>
        <dt className="text-quiet">Payment</dt>
        <dd className="text-right font-semibold">{order.paid ? "Paid" : refund ? "Not used" : "Not paid"}</dd>
        <dt className="text-quiet">Paper</dt>
        <dd className="text-right font-semibold">{order.sheetCount === 1 ? "1 sheet" : `${order.sheetCount} sheets`}</dd>
      </dl>
      <div className="border-t border-rule px-5 py-6">
        <a href={`/s/${order.shop.slug}`} className="block min-h-12 rounded-md border-2 border-board px-5 py-2.5 text-center font-semibold text-board">
          {finished ? "Order again" : "Print something else"}
        </a>
      </div>
    </>
  );
}
