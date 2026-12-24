import "server-only";
import { serverDb } from "./server-db";
import { isOnline } from "./shop-status";
import { expectedMinutes, printNeeds, type PrintNeed } from "./wait";

type Plan = Parameters<typeof printNeeds>[0];

/** The expected wait for an order. With an id, its own print jobs are used once they exist. */
export async function readWait(shopId: string, plan: Plan, orderId?: string): Promise<number | null> {
  const db = serverDb();
  const now = new Date();
  const [devices, printers, jobs] = await Promise.all([
    db.from("devices").select("id, last_seen_at").eq("shop_id", shopId).is("revoked_at", null),
    db.from("printers").select("id, device_id, can_bw, can_colour, can_double_sided, paused, busy_until").eq("shop_id", shopId).eq("enabled", true),
    db
      .from("print_jobs")
      .select("order_id, printer_id, sheets, needs_colour, needs_double_sided")
      .eq("shop_id", shopId)
      .in("stage", ["queued", "printing"])
      .order("queued_at"),
  ]);
  const failed = devices.error ?? printers.error ?? jobs.error;
  if (failed) throw new Error(`Could not read the shop's queue (${failed.code}).`);

  const all = jobs.data!.map((job) => ({ orderId: job.order_id as string, printerId: job.printer_id as string | null, sheets: job.sheets.length as number, colour: job.needs_colour as boolean, doubleSided: job.needs_double_sided as boolean }));
  const lastSeen = new Map(devices.data!.map((device) => [device.id, device.last_seen_at as string | null]));
  const working = printers.data!.map((printer) => ({
    id: printer.id as string,
    bw: printer.can_bw as boolean,
    colour: printer.can_colour as boolean,
    doubleSided: printer.can_double_sided as boolean,
    working: !printer.paused && isOnline(lastSeen.get(printer.device_id) ?? null, now),
    busyUntil: printer.busy_until as string | null,
  }));

  const own = all.filter((job) => job.orderId === orderId);
  if (own.length === 0) return expectedMinutes(printNeeds(plan), working, all, now);
  // Each part waits only for the jobs before it.
  const waits = own.map((job: PrintNeed & { orderId: string }) => {
    const ahead = all.slice(0, all.indexOf(job as (typeof all)[number])).filter((other) => other.printerId === job.printerId);
    return expectedMinutes([job], working, ahead, now);
  });
  return waits.some((wait) => wait === null) ? null : Math.max(...(waits as number[]));
}
