"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { OrderStage } from "@print-shop/shared";
import { underMore, type OrderAction } from "@/lib/order-actions";
import { refundQuestion } from "@/lib/refunds";
import { sendSave } from "./save";

export type OrderForButtons = {
  id: string;
  number: number;
  stage: OrderStage;
  cash: boolean;
  paid: boolean;
  total: string;
  actions: OrderAction[];
  copies: number;
  /** Printed sides in one copy. 0 if it is not known. */
  sidesPerCopy: number;
  /** The customer chose to have the pickup code on the papers. */
  codePrinted: boolean;
};

const LABELS: Record<OrderAction, string> = {
  approve: "Accept: print now",
  reject: "Reject",
  "print-now": "Accept: print now",
  cancel: "Cancel order",
  reprint: "Reprint…",
  "mark-printed": "It came out: mark printed",
  refund: "Give money back…",
  collect: "Collected",
};

/** Asks before anything that takes money or gives it back. Returns false if the shopkeeper says no. */
function confirmed(action: OrderAction, order: OrderForButtons): boolean {
  if (action === "approve" && order.cash && !order.paid) return window.confirm(`Have you taken ${order.total} in cash for order #${order.number}?`);
  if (action === "reject" || action === "cancel") {
    const refund = order.paid ? ` The customer gets ${order.total} back.` : "";
    return window.confirm(`${LABELS[action]} #${order.number}?${refund}`);
  }
  return true;
}

export function OrderButtons({ order }: { order: OrderForButtons }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [reprinting, setReprinting] = useState(false);
  const [showMore, setShowMore] = useState(false);
  if (order.actions.length === 0) return null;

  async function run(action: OrderAction, from?: { copy: number; side: number }) {
    let reason: string | undefined;
    if (action === "refund") {
      const typed = window.prompt(`Why does the customer get ${order.total} back for order #${order.number}?`);
      if (typed === null) return;
      if (!window.confirm(refundQuestion(order))) return;
      reason = typed;
    } else if (!from && !confirmed(action, order)) return;
    setBusy(true);
    setMessage(null);
    const result = await sendSave(`/api/my-shop/orders/${order.id}`, { action, ...from, ...(reason !== undefined ? { reason } : {}) });
    setBusy(false);
    if (!result.ok) return setMessage(result.error);
    setReprinting(false);
    setShowMore(false);
    router.refresh();
  }

  const label = (action: OrderAction) => (action === "approve" && order.cash && !order.paid ? "Cash taken: print" : LABELS[action]);
  const button = (action: OrderAction) => (
    <button
      key={action}
      type="button"
      disabled={busy}
      onClick={() => (action === "reprint" ? setReprinting(!reprinting) : run(action))}
      className={`button ${action === "approve" || action === "print-now" ? "button-main" : ""} ${action === "approve" || action === "print-now" ? "grow" : ""}`}
    >
      {label(action)}
    </button>
  );
  const more = order.actions.filter((action) => underMore(action, order.stage));
  const shown = order.actions.filter((action) => !more.includes(action));
  // In a row of the dashboard "More" sits beside the order, and everything else opens below it, across the row.
  return (
    <>
      {more.length > 0 && (
        <button
          type="button"
          aria-expanded={showMore}
          onClick={() => {
            setShowMore(!showMore);
            setReprinting(false);
          }}
          className="button button-quiet"
        >
          {showMore ? "Less" : "More"}
        </button>
      )}
      <div className="col-span-full">
        {shown.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{shown.map(button)}</div>}
        {showMore && <div className="mt-3 flex flex-wrap gap-2">{more.map(button)}</div>}
        {reprinting && <ReprintForm order={order} busy={busy} onReprint={(from) => run("reprint", from)} />}
        {message && (
          <p role="alert" className="mt-2 text-bad">
            {message}
          </p>
        )}
      </div>
    </>
  );
}

function ReprintForm({ order, busy, onReprint }: { order: OrderForButtons; busy: boolean; onReprint: (from?: { copy: number; side: number }) => void }) {
  // Both start empty, so a reprint from a side always needs a number typed on purpose.
  const [copy, setCopy] = useState(order.copies > 1 ? "" : "1");
  const [side, setSide] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const canPick = order.sidesPerCopy > 0;
  const wholeNumber = (text: string, max: number) => /^\d+$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= max;
  return (
    <form
      aria-label={`Reprint order ${order.number}`}
      className="mt-3 rounded-md bg-desk p-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!wholeNumber(copy, order.copies)) return setProblem(`Type the copy to reprint from: a number from 1 to ${order.copies}.`);
        if (!wholeNumber(side, order.sidesPerCopy)) return setProblem(`Type the side to reprint from: a number from 1 to ${order.sidesPerCopy}.`);
        setProblem(null);
        onReprint({ copy: Number(copy), side: Number(side) });
      }}
    >
      <p>
        {order.codePrinted
          ? "Find the first side that did not come out well. Its code at the bottom, like K7P4 · 3/12, gives the side: 3."
          : "Count the printed sides of the copy from the start, and find the first one that did not come out well."}{" "}
        Its whole sheet is printed again, and everything after it.
      </p>
      {canPick && (
        <div className="mt-2 flex flex-wrap items-end gap-3">
          {order.copies > 1 && (
            <label className="flex flex-col">
              Copy (1 to {order.copies})
              <input type="number" min={1} max={order.copies} value={copy} onChange={(e) => setCopy(e.target.value)} placeholder="?" className="field w-24" required />
            </label>
          )}
          <label className="flex flex-col">
            Side (1 to {order.sidesPerCopy})
            <input type="number" min={1} max={order.sidesPerCopy} value={side} onChange={(e) => setSide(e.target.value)} placeholder="?" className="field w-24" required />
          </label>
          <button type="submit" disabled={busy} className="button button-main">
            Reprint from this side
          </button>
        </div>
      )}
      {problem && (
        <p role="alert" className="mt-2 text-bad">
          {problem}
        </p>
      )}
      <button type="button" disabled={busy} onClick={() => onReprint()} className="button mt-3">
        Reprint the whole order
      </button>
    </form>
  );
}
