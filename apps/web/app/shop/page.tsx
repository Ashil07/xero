import type { OrderStage } from "@print-shop/shared";
import { REFUSALS } from "@/lib/shop-access";
import { pageMember } from "@/lib/shop-member";
import { AutoRefresh } from "./auto-refresh";
import { ShopFrame } from "./shop-frame";

type Props = { searchParams: Promise<{ refused?: string }> };

// Always fresh: the queue changes as orders print.
export const dynamic = "force-dynamic";

/** Orders the shop needs to see in the queue, newest last. */
const QUEUE_STAGES = ["queued", "printing", "printed", "failed", "unsure"] as const satisfies readonly OrderStage[];
const STAGE_WORDS: Record<(typeof QUEUE_STAGES)[number], { text: string; className: string }> = {
  queued: { text: "Waiting to print", className: "text-quiet" },
  printing: { text: "Printing", className: "text-board font-semibold" },
  printed: { text: "Printed, waiting for pickup", className: "text-good" },
  failed: { text: "Failed: check the printer", className: "text-bad font-semibold" },
  unsure: { text: "Unsure: check the paper", className: "text-warn font-semibold" },
};

export default async function ShopHome({ searchParams }: Props) {
  const { db, member } = await pageMember("member");
  const { refused } = await searchParams;
  const { data: orders, error } = await db
    .from("orders")
    .select("order_number, pickup_code, stage")
    .eq("shop_id", member.shopId)
    .in("stage", QUEUE_STAGES)
    .order("order_number", { ascending: false })
    .limit(50);
  if (error) throw new Error(`Could not read the queue (${error.code}).`);

  return (
    <ShopFrame member={member}>
      {refused === "owner-only" && (
        <p role="alert" className="mb-4 rounded border border-warn p-3 text-warn">
          {REFUSALS["owner-only"].message} Ask the owner if something needs changing.
        </p>
      )}
      <h1 className="text-xl font-semibold">Dashboard</h1>
      <AutoRefresh everyMs={10_000} />
      <h2 className="mt-6 text-lg font-semibold">Queue</h2>
      {orders.length === 0 ? (
        <p className="mt-2 text-quiet">No orders are waiting or printed right now.</p>
      ) : (
        <table className="mt-2 w-full border-collapse text-left" aria-label="Queue">
          <thead>
            <tr>
              <th className="border-b border-rule py-2 pr-3">Order</th>
              <th className="border-b border-rule px-3 py-2">Pickup code</th>
              <th className="border-b border-rule px-3 py-2">Stage</th>
            </tr>
          </thead>
          <tbody>
            {[...orders].reverse().map((order) => {
              const words = STAGE_WORDS[order.stage as (typeof QUEUE_STAGES)[number]];
              return (
                <tr key={order.order_number} aria-label={`Order ${order.order_number}`}>
                  <td className="border-b border-rule py-2 pr-3">#{order.order_number}</td>
                  <td className="border-b border-rule px-3 py-2 font-mono">{order.pickup_code}</td>
                  <td className={`border-b border-rule px-3 py-2 ${words.className}`}>{words.text}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </ShopFrame>
  );
}
