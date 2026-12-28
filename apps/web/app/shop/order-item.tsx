import type { ShopOrder } from "./dashboard-data";
import { OrderButtons } from "./order-buttons";

const STAGE_WORDS: Partial<Record<ShopOrder["stage"], { text: string; className: string }>> = {
  queued: { text: "Waiting to print", className: "text-quiet" },
  printing: { text: "Printing", className: "font-semibold text-board" },
  failed: { text: "Failed: check the printer", className: "font-semibold text-bad" },
  unsure: { text: "Unsure: check the paper", className: "font-semibold text-warn" },
};
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** A new order: the code, and the money to take or that it is already paid, then one big button. It looks like a slip of paper on the desk. */
export function NewOrder({ order }: { order: ShopOrder }) {
  return (
    <li aria-label={`Order ${order.buttons.number}`} className="rounded-md bg-white p-4 shadow-[0_1px_2px_#131c3033]">
      <div className="flex items-start justify-between gap-3">
        <p className="text-4xl leading-none font-bold tracking-wide">{order.code}</p>
        <p className="text-right text-2xl leading-none font-bold">
          {order.total}
          {order.cash ? (
            <span className="mt-1 block text-base leading-tight font-normal text-quiet">in cash</span>
          ) : (
            <span className="mt-1 block text-base leading-tight text-good">Paid online</span>
          )}
        </p>
      </div>
      <p className="mt-2">{order.details}</p>
      {!order.cash && <p className="mt-1">Already paid, so take no money. Accept it when the customer is at the counter.</p>}
      <OrderButtons order={order.buttons} />
      <p className="mt-2 text-sm text-quiet">
        Order {order.buttons.number}
        {order.cash && order.expiresAt && `. Ends at ${time(order.expiresAt)} if the cash is not taken.`}
      </p>
    </li>
  );
}

/** An order that is on its way or printed. Smaller, because there is usually nothing to do. */
export function OrderRow({ order }: { order: ShopOrder }) {
  const words = STAGE_WORDS[order.stage];
  return (
    <li aria-label={`Order ${order.buttons.number}`} className="grid grid-cols-[1fr_auto] items-start gap-x-3 py-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-2xl leading-tight font-bold tracking-wide">{order.code}</span>
          {words && <span className={words.className}>{words.text}</span>}
        </p>
        <p className="text-sm">
          {order.details}, {order.total} {order.cash ? "cash" : "paid online"}
        </p>
        {order.waiting && <p className="text-sm text-quiet">{order.waiting}</p>}
        {order.piles && <p className="text-sm font-semibold text-warn">{order.piles}</p>}
        {order.filesGone && <p className="text-sm text-quiet">The files were deleted at closing time the next day, so it cannot be reprinted.</p>}
        <p className="text-sm text-quiet">Order {order.buttons.number}</p>
      </div>
      <OrderButtons order={order.buttons} />
    </li>
  );
}
