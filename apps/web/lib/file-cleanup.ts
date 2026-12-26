import "server-only";
import { cleanupAction } from "./cleanup-rules";
import { serverDb } from "./server-db";
import { FILE_BUCKET_NAME } from "./upload-api";

// Deletes customers' files when the guide says, and ends orders that were never finished.
// Never logs a file's name or path.

const FINISHED = ["collected", "cancelled", "expired"];
/** A file can arrive up to 2 hours after an upload link was made, after its order ended. Look once more. */
const LOOK_AGAIN_MS = 3 * 3600_000;

/**
 * Deletes everything in an order's folder, including files that arrived but were never confirmed and so have no
 * row in order_files, then marks its rows deleted. Safe to run twice. Returns how many stored files were removed.
 */
export async function deleteOrderFolder(orderId: string): Promise<number> {
  const store = serverDb().storage.from(FILE_BUCKET_NAME);
  let removed = 0;
  for (let round = 0; round < 20; round++) {
    const { data, error } = await store.list(orderId, { limit: 1000 });
    if (error) throw new Error(`Could not list an order's files (${error.name}).`);
    const paths = data.filter((item) => item.name).map((item) => `${orderId}/${item.name}`);
    if (paths.length === 0) break;
    const gone = await store.remove(paths);
    if (gone.error) throw new Error(`Could not delete an order's files (${gone.error.name}).`);
    removed += paths.length;
  }
  const marked = await serverDb().from("order_files").update({ deleted_at: new Date().toISOString() }).eq("order_id", orderId).is("deleted_at", null);
  if (marked.error) throw new Error(`Could not mark an order's files deleted (${marked.error.code}).`);
  return removed;
}

export type CleanupSummary = { filesDeleted: number; ordersExpired: number; ordersCancelled: number; problems: number };

/** Runs every 15 minutes. Safe to run twice, or at the same time as the shop's own actions. */
export async function runCleanup(now = new Date()): Promise<CleanupSummary> {
  const db = serverDb();
  const summary: CleanupSummary = { filesDeleted: 0, ordersExpired: 0, ordersCancelled: 0, problems: 0 };

  // Orders that may need something: finished ones with files left, and the ones still going.
  // Finished orders whose files are all deleted are not read again, so this stays small.
  const columns = "id, stage, paid_at, shops (opening_hours), order_files (deleted_at), print_jobs (attempts)";
  const [withFiles, going] = await Promise.all([
    db.from("orders").select(`${columns}, left:order_files!inner (id)`).in("stage", FINISHED).is("left.deleted_at", null).limit(1000),
    db.from("orders").select(columns).in("stage", ["printed", "failed", "unsure", "printing", "queued", "scheduled", "awaiting_approval"]).limit(2000),
  ]);
  const failed = withFiles.error ?? going.error;
  if (failed) throw new Error(`Could not read the orders (${failed.code}).`);
  const orders = [...withFiles.data!, ...going.data!];

  // When each printed, failed or unsure order reached that stage. The last time counts, for one printed again.
  const timed = orders.filter((order) => ["printed", "failed", "unsure", "printing"].includes(order.stage));
  const stageOf = new Map(timed.map((order) => [order.id, order.stage]));
  const reachedAt = new Map<string, string>();
  // In batches, so the request never gets too long for the database's web address.
  for (let start = 0; start < timed.length; start += 100) {
    const { data: events, error: eventsError } = await db
      .from("order_events")
      .select("order_id, new_stage, created_at")
      .in("order_id", timed.slice(start, start + 100).map((order) => order.id))
      .in("new_stage", ["printed", "failed", "unsure", "printing"])
      .order("created_at");
    if (eventsError) throw new Error(`Could not read when orders printed (${eventsError.code ?? eventsError.message}).`);
    for (const event of events) if (stageOf.get(event.order_id) === event.new_stage) reachedAt.set(event.order_id, event.created_at);
  }

  for (const order of orders) {
    const files = (order.order_files as { deleted_at: string | null }[]) ?? [];
    const jobs = (order.print_jobs as { attempts: number }[]) ?? [];
    const shop = order.shops as unknown as { opening_hours: unknown } | null;
    const action = cleanupAction(
      {
        stage: order.stage,
        paidAt: order.paid_at,
        printedAt: order.stage === "printed" ? (reachedAt.get(order.id) ?? null) : null,
        stuckAt: ["failed", "unsure", "printing"].includes(order.stage) ? (reachedAt.get(order.id) ?? null) : null,
        everSent: jobs.some((job) => job.attempts > 0),
        hasFiles: files.some((file) => file.deleted_at === null),
      },
      shop?.opening_hours ?? null,
      now,
    );
    try {
      if (action === "expire" || action === "cancel") {
        // Through the database's own function, as our server. A paid order gets its money back.
        const moved = await db.rpc("transition_order", {
          p_order_id: order.id,
          p_to: action === "expire" ? "expired" : "cancelled",
          p_reason: action === "expire" ? "not collected by closing time the next day" : "paid but not printed by closing time the next day",
        });
        // The order moved on meanwhile, for example the customer collected it. Nothing to do.
        if (moved.error) continue;
        summary[action === "expire" ? "ordersExpired" : "ordersCancelled"]++;
      }
      if (action !== "none") summary.filesDeleted += await deleteOrderFolder(order.id);
    } catch {
      summary.problems++;
    }
  }

  // Look once more in the folders of orders that ended lately, for a file that arrived after them.
  const { data: ended, error: endedError } = await db
    .from("order_events")
    .select("order_id")
    .in("new_stage", FINISHED)
    .gte("created_at", new Date(now.getTime() - LOOK_AGAIN_MS).toISOString());
  if (endedError) throw new Error(`Could not read the orders that ended lately (${endedError.code}).`);
  for (const orderId of new Set(ended.map((event) => event.order_id))) {
    try {
      summary.filesDeleted += await deleteOrderFolder(orderId);
    } catch {
      summary.problems++;
    }
  }
  return summary;
}
