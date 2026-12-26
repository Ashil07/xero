import type { OrderSettings, OrderStage } from "@print-shop/shared";
import { twoPilesWarning } from "@/lib/mixed-files";
import { rupees } from "@/lib/money";
import { orderDetails, orderPageCount } from "@/lib/order-details";
import { printerState } from "@/lib/printer-state";
import { actionsFor, sidesPerCopy } from "@/lib/order-actions";
import { REFUSALS } from "@/lib/shop-access";
import { pageMember } from "@/lib/shop-member";
import { waitReason, type ShopDevice, type ShopPrinter } from "@/lib/wait-reason";
import { AutoRefresh } from "./auto-refresh";
import { OrderButtons, type OrderForButtons } from "./order-buttons";
import { PickupBox } from "./pickup-box";
import { PrinterButtons } from "./printer-buttons";
import { RefundButton } from "./refund-button";
import { mayMarkReturned, refundAdvice } from "@/lib/refunds";
import { ShopFrame } from "./shop-frame";

type Props = { searchParams: Promise<{ refused?: string }> };

// Always fresh: the queue changes as orders print.
export const dynamic = "force-dynamic";

/** Orders the shop needs to see, newest last. */
const SHOWN_STAGES = ["awaiting_approval", "scheduled", "queued", "printing", "printed", "failed", "unsure"] as const satisfies readonly OrderStage[];
type ShownStage = (typeof SHOWN_STAGES)[number];
const STAGE_WORDS: Record<ShownStage, { text: string; className: string }> = {
  awaiting_approval: { text: "Waiting for approval", className: "text-warn font-semibold" },
  scheduled: { text: "Paid, waiting for the customer", className: "text-quiet" },
  queued: { text: "Waiting to print", className: "text-quiet" },
  printing: { text: "Printing", className: "text-board font-semibold" },
  printed: { text: "Printed, waiting for pickup", className: "text-good" },
  failed: { text: "Failed: check the printer", className: "text-bad font-semibold" },
  unsure: { text: "Unsure: check the paper", className: "text-warn font-semibold" },
};
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export default async function ShopHome({ searchParams }: Props) {
  const { db, member } = await pageMember("member");
  const { refused } = await searchParams;
  const { data: orders, error } = await db
    .from("orders")
    .select(
      "id, order_number, pickup_code, stage, payment_method, total_paise, paid_at, expires_at, settings, refund_status, mixed_file_mode, colour_sheets, sheet_count, order_files (page_count, deleted_at)",
    )
    .eq("shop_id", member.shopId)
    .in("stage", SHOWN_STAGES)
    .order("order_number", { ascending: false })
    .limit(50);
  if (error) throw new Error(`Could not read the queue (${error.code}).`);
  const reasons = await waitReasons(db, member.shopId, orders.filter((order) => order.stage === "queued").map((order) => order.id));
  const printers = await shopPrinters(db, member.shopId);
  const refunds = await dueRefunds(db, member.shopId);
  // The time of this request. The page is made fresh for every request (force-dynamic).
  const now = new Date().getTime();

  const rows = [...orders].reverse().map((order) => {
    const settings = order.settings as OrderSettings;
    const files = (order.order_files as { page_count: number | null; deleted_at: string | null }[]) ?? [];
    const pageCount = files.filter((file) => !file.deleted_at).reduce((sum, file) => sum + (file.page_count ?? 0), 0);
    const reprintable = ["printed", "failed", "unsure"].includes(order.stage) && pageCount > 0;
    // A failed or unsure order keeps its place on the dashboard after its files are deleted, but cannot be reprinted.
    const filesGone = ["printed", "failed", "unsure"].includes(order.stage) && pageCount === 0;
    const forButtons: OrderForButtons = {
      id: order.id,
      number: order.order_number,
      cash: order.payment_method === "cash",
      paid: order.paid_at !== null,
      total: rupees(order.total_paise),
      actions: actionsFor(order.stage as OrderStage, { owner: member.role === "owner", paid: order.paid_at !== null }).filter(
        (action) => !(filesGone && action === "reprint"),
      ),
      copies: settings?.copies ?? 1,
      sidesPerCopy: reprintable ? sidesPerCopy({ ...settings, oneSidePages: settings.oneSidePages ?? [] }, pageCount) : 0,
      marginCode: settings?.marginCode ?? true,
    };
    const piles = twoPilesWarning({ mixedFileMode: order.mixed_file_mode, colourSheets: order.colour_sheets ?? [], sheetCount: order.sheet_count ?? 0 });
    const details = orderDetails({
      settings: settings ?? null,
      pageCount: orderPageCount(files, order.paid_at),
      sheetCount: order.sheet_count ?? 0,
      colourSheets: order.colour_sheets ?? [],
      totalPaise: order.total_paise ?? 0,
      paymentMethod: order.payment_method,
    });
    return { order, forButtons, piles, filesGone, details };
  });
  const waiting = rows.filter(({ order }) => order.stage === "awaiting_approval");
  const queue = rows.filter(({ order }) => order.stage !== "awaiting_approval");

  return (
    <ShopFrame member={member}>
      {refused === "owner-only" && (
        <p role="alert" className="mb-4 rounded border border-warn p-3 text-warn">
          {REFUSALS["owner-only"].message} Ask the owner if something needs changing.
        </p>
      )}
      <h1 className="text-xl font-semibold">Dashboard</h1>
      <AutoRefresh everyMs={10_000} />
      <PickupBox />

      <h2 className="mt-6 text-lg font-semibold">Waiting for approval</h2>
      {waiting.length === 0 ? (
        <p className="mt-2 text-quiet">No orders are waiting for approval.</p>
      ) : (
        <ul className="mt-2 space-y-3" aria-label="Waiting for approval">
          {waiting.map(({ order, forButtons, details }) => (
            <li key={order.id} aria-label={`Order ${order.order_number}`} className="rounded border border-rule p-3">
              <p>
                <span className="font-semibold">#{order.order_number}</span> <span className="font-mono">{order.pickup_code}</span> ·{" "}
                {order.payment_method === "cash" ? `Cash, ${forButtons.total}` : `Paid online, ${forButtons.total}`}
              </p>
              <p className="text-sm">{details}</p>
              {order.payment_method === "cash" && order.expires_at && (
                <p className="text-sm text-quiet">Take the cash, then approve. Ends at {time(order.expires_at)} if not approved.</p>
              )}
              <OrderButtons order={forButtons} />
            </li>
          ))}
        </ul>
      )}

      {refunds.length > 0 && (
        <>
          <h2 className="mt-6 text-lg font-semibold">Money to give back</h2>
          <ul className="mt-2 space-y-3" aria-label="Money to give back">
            {refunds.map((refund) => (
              <li key={refund.id} aria-label={`Refund for order ${refund.orderNumber}`} className="rounded border border-warn p-3">
                <p>
                  <span className="font-semibold">#{refund.orderNumber}</span> <span className="font-mono">{refund.pickupCode}</span> ·{" "}
                  {rupees(refund.amountPaise)} {refund.provider === "cash" ? "in cash" : "paid online"}
                </p>
                <p className="text-sm text-quiet">{refundAdvice(refund)}</p>
                {mayMarkReturned(refund, member.role === "owner") && <RefundButton paymentId={refund.id} amount={rupees(refund.amountPaise)} />}
              </li>
            ))}
          </ul>
        </>
      )}

      <h2 className="mt-6 text-lg font-semibold">Printers</h2>
      {printers.length === 0 ? (
        <p className="mt-2 text-quiet">No printer is switched on. Switch one on in PC and printers.</p>
      ) : (
        <ul className="mt-2 space-y-2" aria-label="Printers">
          {printers.map((printer) => (
            <li key={printer.id} aria-label={printer.name} className="flex flex-wrap items-center gap-3">
              <span className="font-semibold">{printer.name}</span>
              <PrinterButtons printer={printer} now={now} />
            </li>
          ))}
        </ul>
      )}

      <h2 className="mt-6 text-lg font-semibold">Queue</h2>
      {queue.length === 0 ? (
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
            {queue.map(({ order, forButtons, piles, filesGone, details }) => {
              const words = STAGE_WORDS[order.stage as ShownStage];
              return (
                <tr key={order.id} aria-label={`Order ${order.order_number}`}>
                  <td className="border-b border-rule py-2 pr-3 align-top">
                    #{order.order_number}
                    <span className="block text-sm text-quiet">{details}</span>
                  </td>
                  <td className="border-b border-rule px-3 py-2 align-top font-mono">{order.pickup_code}</td>
                  <td className={`border-b border-rule px-3 py-2 ${words.className}`}>
                    {words.text}
                    {reasons.get(order.id) && <span className="block text-sm font-normal text-quiet">{reasons.get(order.id)}</span>}
                    {piles && <span className="block text-sm font-semibold text-warn">{piles}</span>}
                    {filesGone && (
                      <span className="block text-sm font-normal text-quiet">The files were deleted at closing time the next day, so it cannot be reprinted.</span>
                    )}
                    <OrderButtons order={forButtons} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </ShopFrame>
  );
}

/** Payments still to be returned to a customer, oldest first. */
async function dueRefunds(db: Awaited<ReturnType<typeof pageMember>>["db"], shopId: string) {
  const { data, error } = await db
    .from("payments")
    .select("id, provider, amount_paise, refund_problem, created_at, orders!inner (order_number, pickup_code, shop_id)")
    .eq("status", "refund_due")
    .eq("orders.shop_id", shopId)
    .order("created_at");
  if (error) throw new Error(`Could not read the money to give back (${error.code}).`);
  return data.map((row) => {
    const order = row.orders as unknown as { order_number: number; pickup_code: string };
    return { id: row.id, provider: row.provider, amountPaise: row.amount_paise, problem: row.refund_problem as string | null, orderNumber: order.order_number, pickupCode: order.pickup_code };
  });
}

/** Switched-on printers of PCs that are still paired, with whether they are paused or busy. */
async function shopPrinters(db: Awaited<ReturnType<typeof pageMember>>["db"], shopId: string) {
  const { data, error } = await db
    .from("printers")
    .select("id, windows_name, paused, busy_until, problem, devices!inner (name, last_seen_at, revoked_at)")
    .eq("shop_id", shopId)
    .eq("enabled", true)
    .is("devices.revoked_at", null)
    .order("windows_name");
  if (error) throw new Error(`Could not read the printers (${error.code}).`);
  const now = new Date();
  return data.map((row) => {
    const pc = row.devices as unknown as { name: string; last_seen_at: string | null };
    const state = printerState({ paused: row.paused, busyUntil: row.busy_until, problem: row.problem, pcName: pc.name, pcLastSeenAt: pc.last_seen_at }, now);
    return { id: row.id, name: row.windows_name, paused: row.paused, busyUntil: row.busy_until as string | null, state };
  });
}

/** Why each waiting order is waiting, from its first waiting job. */
async function waitReasons(db: Awaited<ReturnType<typeof pageMember>>["db"], shopId: string, orderIds: string[]): Promise<Map<string, string>> {
  const reasons = new Map<string, string>();
  if (orderIds.length === 0) return reasons;
  const [jobs, printers, devices] = await Promise.all([
    db.from("print_jobs").select("order_id, printer_id, needs_colour, needs_double_sided, attempts").in("order_id", orderIds).eq("stage", "queued").order("queued_at"),
    db
      .from("printers")
      .select("id, windows_name, device_id, enabled, paused, busy_until, can_bw, can_colour, can_double_sided, problem")
      .eq("shop_id", shopId),
    db.from("devices").select("id, name, last_seen_at, revoked_at").eq("shop_id", shopId),
  ]);
  const failed = jobs.error ?? printers.error ?? devices.error;
  if (failed) throw new Error(`Could not read why orders are waiting (${failed.code}).`);

  const shopPrinters: ShopPrinter[] = printers.data!.map((row) => ({
    id: row.id,
    name: row.windows_name,
    deviceId: row.device_id,
    enabled: row.enabled,
    paused: row.paused,
    busyUntil: row.busy_until,
    bw: row.can_bw,
    colour: row.can_colour,
    doubleSided: row.can_double_sided,
    problem: row.problem,
  }));
  const shopDevices: ShopDevice[] = devices.data!.map((row) => ({ id: row.id, name: row.name, lastSeenAt: row.last_seen_at, removed: row.revoked_at !== null }));
  const now = new Date();
  for (const job of jobs.data!) {
    if (reasons.has(job.order_id)) continue;
    reasons.set(
      job.order_id,
      waitReason(
        { printerId: job.printer_id, colour: job.needs_colour, doubleSided: job.needs_double_sided, attempts: job.attempts },
        shopPrinters,
        shopDevices,
        now,
      ),
    );
  }
  return reasons;
}
