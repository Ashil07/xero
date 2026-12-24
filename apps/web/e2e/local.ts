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
