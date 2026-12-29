import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { encrypt, keyName } from "../lib/payments/secrets";

/** The local database, with the server's key. playwright.config.ts has checked that it is local. */
export const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
export const files = db.storage.from("order-files");

export const SHOP = "sample-shop";

/** What the database has for a file, or null. */
export async function savedFile(storagePath: string) {
  const { data, error } = await db.from("order_files").select("mime_type, order_id").eq("storage_path", storagePath).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** Logs in as someone at the sample shop, or as its PC. The logins are made by pnpm seed. */
export async function loginAs(who: "staff" | "pc") {
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({ email: `${who}@sample.test`, password: "sample-shop-only" });
  if (error) throw new Error(`Could not log in as ${who}: ${error.message}`);
  return client;
}

/** Prints one waiting job on each printer, like the shop's PC. */
export async function printNext(pc: Awaited<ReturnType<typeof loginAs>>) {
  await pc.rpc("device_heartbeat");
  const { data: printers } = await pc.from("printers").select("id");
  for (const { id } of printers!) {
    const { data: jobs } = await pc.rpc("start_print_job", { p_printer_id: id });
    for (const job of jobs ?? []) await pc.rpc("finish_print_job", { p_job_id: job.id, p_result: "printed" });
  }
}

/** The same id every time. A random one could look like a shop that the database tests make. */
export const testShopId = (slug: string) =>
  `5e570000-0000-4000-8000-${createHash("sha256").update(slug).digest("hex").slice(0, 12)}`;

const ALWAYS_OPEN = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ["00:00", "23:59"]]));

/**
 * A shop of its own for online payments, so the sample shop and its keys stay as they are.
 * Safe to run again. seenMinutesAgo is when its PC was last online.
 */
export async function onlineShop(slug: string, { seenMinutesAgo = 0 } = {}) {
  const must = <T>({ data, error }: { data: T; error: { message: string } | null }) => {
    if (error) throw new Error(error.message);
    return data!;
  };
  const shop = must(await db.from("shops").upsert({ id: testShopId(slug), slug, name: `Test: ${slug}`, opening_hours: ALWAYS_OPEN }, { onConflict: "slug" }).select("id").single());
  const known = must(await db.from("devices").select("id").eq("shop_id", shop.id).limit(1))[0];
  // An hour ahead, because the tests can run longer than the 3 minutes that a PC counts as online.
  const last_seen_at = new Date(Date.now() + (seenMinutesAgo ? -seenMinutesAgo : 60) * 60_000).toISOString();
  const pc = must(await db.from("devices").upsert({ ...known, shop_id: shop.id, name: "Test PC", last_seen_at }).select("id").single());
  if (!known) {
    must(await db.from("printers").insert({ shop_id: shop.id, device_id: pc.id, windows_name: "Test", can_bw: true, can_colour: false, can_double_sided: true }).select());
  }
  must(await db.from("rates").upsert({ shop_id: shop.id, kind: "bw", sides: "single", price_paise: 200 }, { onConflict: "shop_id,kind,sides" }).select());
  const webhookSecret = `hook-${slug}`;
  const save = (field: Parameters<typeof keyName>[1], value: string) => encrypt(value, keyName(shop.id, field));
  const keys = { key_id_encrypted: save("key_id", "rzp_test_fake"), key_secret_encrypted: save("key_secret", "fake-secret"), webhook_secret_encrypted: save("webhook_secret", webhookSecret) };
  const account = must(await db.from("shop_payment_accounts").upsert({ shop_id: shop.id, provider: "razorpay", ...keys }, { onConflict: "shop_id,provider" }).select("id").single());
  return { slug, account: account.id as string, webhookSecret };
}

/** Gives a test shop an owner of its own, so that no test saves anything as the sample shop's owner. Returns the login. */
export async function ownerOf(slug: string) {
  const login = { email: `${slug}@sample.test`, password: "sample-shop-only" };
  const { data: known } = await db.from("shop_members").select("user_id").eq("shop_id", testShopId(slug)).eq("role", "owner").maybeSingle();
  if (known) return login;
  const made = await db.auth.admin.createUser({ ...login, email_confirm: true });
  if (made.error) throw new Error(made.error.message);
  const { error } = await db.from("shop_members").insert({ shop_id: testShopId(slug), user_id: made.data.user.id, role: "owner" });
  if (error) throw new Error(error.message);
  return login;
}

/** Adds a payment to the fake Razorpay, as if the customer had paid. Returns its id. */
export async function payAtRazorpay(razorpayOrder: string, amount: number, status = "captured", refund = "processed") {
  const id = `pay_${crypto.randomUUID()}`;
  const response = await fetch(`http://127.0.0.1:3199/test/orders/${razorpayOrder}/payments`, { method: "POST", body: JSON.stringify({ id, amount, status, refund }) });
  if (!response.ok) throw new Error("The fake Razorpay did not take the payment.");
  return id;
}

/** The refunds that the fake Razorpay has for a payment. */
export async function refundsAtRazorpay(paymentId: string): Promise<{ id: string; amount: number; status: string }[]> {
  return (await fetch(`http://127.0.0.1:3199/test/payments/${paymentId}`)).json();
}
/** Changes how its next refund goes, or the status of the ones it has. */
export async function changeRefunds(paymentId: string, change: { refund?: string; status?: string }) {
  await fetch(`http://127.0.0.1:3199/test/payments/${paymentId}`, { method: "POST", body: JSON.stringify(change) });
}
