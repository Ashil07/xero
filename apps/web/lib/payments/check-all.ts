import "server-only";
import { serverDb } from "../server-db";
import { expireOrder, settleOrder } from "./settle";

const HOUR_MS = 60 * 60_000;
/** Razorpay tells us late about very few payments, so old ones are asked about once an hour. */
const LOOK_BACK_MS = 24 * HOUR_MS;
const AT_ONCE = 5;
const LIMIT = 300;

/** The 5-minute check: finds payments whose webhook never came, and ends orders that nobody paid. */
export async function checkAll(now = new Date()): Promise<{ checked: number; expired: number; failed: number }> {
  const db = serverDb();
  const since = new Date(now.getTime() - (now.getUTCMinutes() < 5 ? LOOK_BACK_MS : HOUR_MS)).toISOString();
  const [open, overdue] = await Promise.all([
    db.from("payments").select("order_id").eq("provider", "razorpay").eq("status", "created").gte("created_at", since).order("created_at", { ascending: false }).limit(LIMIT),
    db
      .from("orders")
      .select("id, stage")
      .in("stage", ["uploaded", "awaiting_payment", "awaiting_approval"])
      .is("paid_at", null)
      .lte("expires_at", now.toISOString())
      .order("expires_at")
      .limit(LIMIT),
  ]);
  const problem = open.error ?? overdue.error;
  if (problem) throw new Error(`Could not read the open payments (${problem.code}).`);

  const toSettle = new Set(open.data!.map((payment) => payment.order_id as string));
  const toExpire: string[] = [];
  for (const { id, stage } of overdue.data!) {
    if (stage === "awaiting_payment") toSettle.add(id);
    else toExpire.push(id);
  }
  // One shop with a broken key must not stop the check for the others.
  const settled = await each([...toSettle], settleOrder);
  const expired = await each(toExpire, expireOrder);
  return { checked: toSettle.size, expired: toExpire.length, failed: settled + expired };
}

/** Runs a few at a time. Returns how many failed. */
async function each(ids: string[], work: (id: string) => Promise<void>): Promise<number> {
  let failed = 0;
  for (let at = 0; at < ids.length; at += AT_ONCE) {
    const results = await Promise.allSettled(ids.slice(at, at + AT_ONCE).map(work));
    for (const result of results) {
      if (result.status === "fulfilled") continue;
      failed++;
      console.error("Payment check failed:", result.reason instanceof Error ? result.reason.message : "unknown error");
    }
  }
  return failed;
}
