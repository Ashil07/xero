import { createClient } from "@supabase/supabase-js";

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
