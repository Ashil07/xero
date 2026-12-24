"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { OrderAction } from "@/lib/order-actions";
import { sendSave } from "./save";

export type OrderForButtons = {
  id: string;
  number: number;
  cash: boolean;
  paid: boolean;
  total: string;
  actions: OrderAction[];
  copies: number;
  /** Printed sides in one copy, as in the margin code. 0 if it is not known. */
  sidesPerCopy: number;
  marginCode: boolean;
};

const LABELS: Record<OrderAction, string> = {
  approve: "Approve",
  reject: "Reject",
  "print-now": "Customer is here: print now",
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
  if (order.actions.length === 0) return null;

  async function run(action: OrderAction, from?: { copy: number; side: number }) {
    let reason: string | undefined;
    if (action === "refund") {
      const typed = window.prompt(`Why does the customer get ${order.total} back for order #${order.number}?`);
      if (typed === null) return;
      if (!window.confirm(`Give ${order.total} back for order #${order.number}? Online payments go back through Razorpay within minutes.`)) return;
      reason = typed;
    } else if (!from && !confirmed(action, order)) return;
    setBusy(true);
    setMessage(null);
    const result = await sendSave(`/api/my-shop/orders/${order.id}`, { action, ...from, ...(reason !== undefined ? { reason } : {}) });
    setBusy(false);
    if (!result.ok) return setMessage(result.error);
    setReprinting(false);
    router.refresh();
  }

  const approveLabel = order.cash && !order.paid ? "Cash taken: print" : LABELS.approve;
  return (
    <div className="mt-2">
      <div className="flex flex-wrap gap-2">
        {order.actions.map((action) => (
          <button
            key={action}
            type="button"
            disabled={busy}
            onClick={() => (action === "reprint" ? setReprinting(!reprinting) : run(action))}
            className={`rounded px-3 py-1 text-sm font-normal disabled:opacity-60 ${
              action === "approve" ? "bg-board font-semibold text-white" : "border border-rule text-black"
            }`}
          >
            {action === "approve" ? approveLabel : LABELS[action]}
          </button>
        ))}
      </div>
      {reprinting && <ReprintForm order={order} busy={busy} onReprint={(from) => run("reprint", from)} />}
      {message && (
        <p role="alert" className="mt-1 text-sm font-normal text-bad">
          {message}
        </p>
      )}
    </div>
  );
}

function ReprintForm({ order, busy, onReprint }: { order: OrderForButtons; busy: boolean; onReprint: (from?: { copy: number; side: number }) => void }) {
  const [copy, setCopy] = useState("1");
  const [side, setSide] = useState("1");
  const canPick = order.sidesPerCopy > 0;
  return (
    <form
      aria-label={`Reprint order ${order.number}`}
      className="mt-2 rounded border border-rule p-3 text-sm font-normal text-black"
      onSubmit={(event) => {
        event.preventDefault();
        onReprint({ copy: Number(copy), side: Number(side) });
      }}
    >
      <p>
        {order.marginCode
          ? "Find the first side that did not come out well. Its code at the bottom, like K7P4 · 3/12, gives the side: 3."
          : "Count the sides of the copy from the start, and find the first one that did not come out well."}{" "}
        Its whole sheet is printed again, and everything after it.
      </p>
      {canPick && (
        <div className="mt-2 flex flex-wrap items-end gap-3">
          {order.copies > 1 && (
            <label className="flex flex-col">
              Copy (1 to {order.copies})
              <input type="number" min={1} max={order.copies} value={copy} onChange={(e) => setCopy(e.target.value)} className="w-20 rounded border border-rule p-1" required />
            </label>
          )}
          <label className="flex flex-col">
            Side (1 to {order.sidesPerCopy})
            <input type="number" min={1} max={order.sidesPerCopy} value={side} onChange={(e) => setSide(e.target.value)} className="w-20 rounded border border-rule p-1" required />
          </label>
          <button type="submit" disabled={busy} className="rounded bg-board px-3 py-1 font-semibold text-white disabled:opacity-60">
            Reprint from this side
          </button>
        </div>
      )}
      <button type="button" disabled={busy} onClick={() => onReprint()} className="mt-2 rounded border border-rule px-3 py-1 disabled:opacity-60">
        Reprint the whole order
      </button>
    </form>
  );
}
