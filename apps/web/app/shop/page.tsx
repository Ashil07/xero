import type { Metadata } from "next";
import { APP_NAME } from "@print-shop/shared";
import { REFUSALS } from "@/lib/shop-access";
import { pageMember } from "@/lib/shop-member";
import { AutoRefresh } from "./auto-refresh";
import { dueRefunds, newOrderCount, shopOrders, shopPrinters, type ShopOrder } from "./dashboard-data";
import { NewOrder, OrderRow } from "./order-item";
import { PickupBox } from "./pickup-box";
import { PrinterButtons } from "./printer-buttons";
import { RefundList } from "./refund-list";
import { ShopFrame } from "./shop-frame";

type Props = { searchParams: Promise<{ refused?: string }> };

// Always fresh: the queue changes as orders print.
export const dynamic = "force-dynamic";

/** Puts the number of new orders in the browser tab, so it is seen from another tab. */
export async function generateMetadata(): Promise<Metadata> {
  const { db, member } = await pageMember("member");
  const count = await newOrderCount(db, member.shopId);
  return { title: count > 0 ? `(${count}) New orders | ${APP_NAME}` : `Dashboard | ${APP_NAME}` };
}

/** Printed orders shown at once. The rest are folded away, and the pickup code finds any of them. */
const READY_SHOWN = 12;

export default async function ShopHome({ searchParams }: Props) {
  const { db, member } = await pageMember("member");
  const { refused } = await searchParams;
  const isOwner = member.role === "owner";
  const [{ orders, printedCount }, printers, refunds] = await Promise.all([
    shopOrders(db, member.shopId, isOwner),
    shopPrinters(db, member.shopId),
    dueRefunds(db, member.shopId),
  ]);
  // The time of this request. The page is made fresh for every request (force-dynamic).
  const now = new Date().getTime();

  const inGroup = (group: ShopOrder["group"]) => orders.filter((order) => order.group === group);
  const fresh = inGroup("new");
  const check = inGroup("check");
  const printing = inGroup("printing");
  const ready = inGroup("ready");

  return (
    <ShopFrame member={member} wide>
      <h1 className="sr-only">Dashboard</h1>
      <AutoRefresh everyMs={10_000} />
      {refused === "owner-only" && (
        <p role="alert" className="mb-4 rounded-md border border-warn p-4 text-warn">
          {REFUSALS["owner-only"].message} Ask the owner if something needs changing.
        </p>
      )}

      <PickupBox />

      <div className="mt-6 grid gap-x-8 gap-y-8 lg:grid-cols-[1.2fr_1fr_1fr]">
        <section className="-mx-4 self-start bg-desk p-4 sm:mx-0 sm:rounded-md">
          <GroupHeading name="New orders" count={fresh.length} />
          {fresh.length === 0 ? (
            <p className="mt-2 text-quiet">No new orders. They show up here by themselves.</p>
          ) : (
            <ul className="mt-3 space-y-3" aria-label="New orders">
              {fresh.map((order) => (
                <NewOrder key={order.buttons.id} order={order} />
              ))}
            </ul>
          )}
        </section>

        <section className="lg:pt-4">
          {/* Failed and unsure orders come first: nothing happens to them until someone looks at the paper. */}
          {check.length > 0 && (
            <div className="mb-6">
              <GroupHeading name="Check these first" count={check.length} />
              <ul className="mt-1 divide-y divide-rule" aria-label="Check these first">
                {check.map((order) => (
                  <OrderRow key={order.buttons.id} order={order} />
                ))}
              </ul>
            </div>
          )}
          <GroupHeading name="Printing" count={printing.length} />
          {printing.length === 0 ? (
            <p className="mt-2 text-quiet">Nothing is waiting to print.</p>
          ) : (
            <ul className="mt-1 divide-y divide-rule" aria-label="Printing">
              {printing.map((order) => (
                <OrderRow key={order.buttons.id} order={order} />
              ))}
            </ul>
          )}
          <h3 className="mt-6 text-lg font-bold">Printers</h3>
          {printers.length === 0 ? (
            <p className="mt-1 text-quiet">No printer is switched on. Switch one on in PC and printers.</p>
          ) : (
            <ul className="mt-1 divide-y divide-rule" aria-label="Printers">
              {printers.map((printer) => (
                <li key={printer.id} aria-label={printer.name} className="py-3">
                  <p className="font-semibold">{printer.name}</p>
                  <PrinterButtons printer={printer} now={now} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lg:pt-4">
          {refunds.length > 0 && (
            <div className="mb-6">
              <RefundList refunds={refunds} isOwner={isOwner} />
            </div>
          )}
          <GroupHeading name="Ready for pickup" count={printedCount} />
          {ready.length === 0 ? (
            <p className="mt-2 text-quiet">Nothing is waiting for pickup.</p>
          ) : (
            <ReadyList orders={ready.slice(0, READY_SHOWN)} />
          )}
          {ready.length > READY_SHOWN && (
            <details className="mt-3">
              <summary className="cursor-pointer font-semibold">Show {ready.length - READY_SHOWN} older orders</summary>
              <ReadyList orders={ready.slice(READY_SHOWN)} />
              {printedCount > ready.length && <p className="mt-2 text-quiet">Find anything older with its pickup code.</p>}
            </details>
          )}
        </section>
      </div>
    </ShopFrame>
  );
}

function GroupHeading({ name, count }: { name: string; count: number }) {
  return (
    <h2 className="flex items-baseline justify-between gap-3 text-xl font-bold">
      {name}
      {count > 0 && <span>{count}</span>}
    </h2>
  );
}

function ReadyList({ orders }: { orders: ShopOrder[] }) {
  return (
    <ul className="mt-1 divide-y divide-rule" aria-label="Ready for pickup">
      {orders.map((order) => (
        <OrderRow key={order.buttons.id} order={order} />
      ))}
    </ul>
  );
}
