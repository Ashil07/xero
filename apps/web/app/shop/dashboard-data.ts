// What the dashboard reads from the database. Row level security keeps every read to the shop of the person signed in.
import type { OrderSettings, OrderStage } from "@print-shop/shared";
import { twoPilesWarning } from "@/lib/mixed-files";
import { rupees } from "@/lib/money";
import { actionsFor, sidesPerCopy } from "@/lib/order-actions";
import { orderDetails, orderPageCount } from "@/lib/order-details";
import { groupOf, OPEN_STAGES, type OrderGroup, type ShownStage } from "@/lib/order-groups";
import { printerState } from "@/lib/printer-state";
import type { pageMember } from "@/lib/shop-member";
import { waitReason, type ShopDevice, type ShopPrinter } from "@/lib/wait-reason";
import type { OrderForButtons } from "./order-buttons";

type Db = Awaited<ReturnType<typeof pageMember>>["db"];

const COLUMNS =
  "id, order_number, pickup_code, stage, payment_method, total_paise, paid_at, expires_at, settings, mixed_file_mode, colour_sheets, sheet_count, order_files (page_count, deleted_at)";

export type ShopOrder = {
  code: string;
  stage: ShownStage;
  group: OrderGroup;
  total: string;
  cash: boolean;
  expiresAt: string | null;
  /** Pages, copies, sides and colour in words. */
  details: string;
  /** Why it is still waiting to print. */
  waiting: string | null;
  /** Shown when colour and black and white sheets come out in two piles. */
  piles: string | null;
  /** Its files are deleted, so it cannot be printed again. */
  filesGone: boolean;
  buttons: OrderForButtons;
};

/** How many printed orders are loaded. Older ones are still found by their pickup code. */
const PRINTED_LOADED = 50;

/** The orders on the dashboard. Oldest first, except printed ones: the customer at the counter is usually the latest. */
export async function shopOrders(db: Db, shopId: string, isOwner: boolean): Promise<{ orders: ShopOrder[]; printedCount: number }> {
  // Read apart, so papers nobody collected can never push a waiting order off the screen.
  const [open, printed] = await Promise.all([
    db.from("orders").select(COLUMNS).eq("shop_id", shopId).in("stage", OPEN_STAGES).order("order_number").limit(200),
    db
      .from("orders")
      .select(COLUMNS, { count: "exact" })
      .eq("shop_id", shopId)
      .eq("stage", "printed")
      .order("order_number", { ascending: false })
      .limit(PRINTED_LOADED),
  ]);
  const failed = open.error ?? printed.error;
  if (failed) throw new Error(`Could not read the queue (${failed.code}).`);
  const rows = [...open.data!, ...printed.data!];
  const reasons = await waitReasons(db, shopId, rows.filter((order) => order.stage === "queued").map((order) => order.id));

  const orders = rows.map((order): ShopOrder => {
    const settings = order.settings as OrderSettings;
    const files = (order.order_files as { page_count: number | null; deleted_at: string | null }[]) ?? [];
    const pageCount = files.filter((file) => !file.deleted_at).reduce((sum, file) => sum + (file.page_count ?? 0), 0);
    const finished = ["printed", "failed", "unsure"].includes(order.stage);
    // A failed or unsure order keeps its place on the dashboard after its files are deleted, but cannot be reprinted.
    const filesGone = finished && pageCount === 0;
    const stage = order.stage as ShownStage;
    const paid = order.paid_at !== null;
    const cash = order.payment_method === "cash";
    const total = rupees(order.total_paise);
    return {
      code: order.pickup_code,
      stage,
      group: groupOf(stage),
      total,
      cash,
      expiresAt: order.expires_at,
      details: orderDetails({
        settings: settings ?? null,
        pageCount: orderPageCount(files, order.paid_at),
        sheetCount: order.sheet_count ?? 0,
        colourSheets: order.colour_sheets ?? [],
      }),
      waiting: reasons.get(order.id) ?? null,
      piles: twoPilesWarning({ mixedFileMode: order.mixed_file_mode, colourSheets: order.colour_sheets ?? [], sheetCount: order.sheet_count ?? 0 }),
      filesGone,
      buttons: {
        id: order.id,
        number: order.order_number,
        stage: order.stage as OrderStage,
        cash,
        paid,
        total,
        actions: actionsFor(order.stage as OrderStage, { owner: isOwner, paid }).filter((action) => !(filesGone && action === "reprint")),
        copies: settings?.copies ?? 1,
        sidesPerCopy: finished && !filesGone ? sidesPerCopy({ ...settings, oneSidePages: settings.oneSidePages ?? [] }, pageCount) : 0,
        codePrinted: settings?.marginCode ?? false,
      },
    };
  });
  return { orders, printedCount: printed.count ?? printed.data!.length };
}

/** How many orders wait for the shop to approve them. */
export async function newOrderCount(db: Db, shopId: string): Promise<number> {
  const { count, error } = await db.from("orders").select("id", { count: "exact", head: true }).eq("shop_id", shopId).eq("stage", "awaiting_approval");
  if (error) throw new Error(`Could not count the new orders (${error.code}).`);
  return count ?? 0;
}

/** Payments still to be returned to a customer, oldest first. */
export async function dueRefunds(db: Db, shopId: string) {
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
export async function shopPrinters(db: Db, shopId: string) {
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
export async function waitReasons(db: Db, shopId: string, orderIds: string[]): Promise<Map<string, string>> {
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
