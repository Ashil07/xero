import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseUrl } from "./server-db";
import { publishableKey } from "./shop-auth";

export type Device = { db: SupabaseClient; deviceId: string; shopId: string };

/**
 * Checks that a request comes from a paired shop PC, using the PC's own login in the Authorization header.
 * Returns the PC, with a database connection that acts as the PC, so the database's access rules apply.
 */
export async function deviceFromRequest(request: Request): Promise<Device | Response> {
  const token = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  const signedOut = Response.json({ error: "The PC is signed out. Restart the print program." }, { status: 401 });
  if (!token) return signedOut;

  const db = createClient(supabaseUrl(), publishableKey(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // getUser asks the login server, so a forged or deleted login is not accepted.
  const { data } = await db.auth.getUser(token);
  if (!data.user) return signedOut;

  const { data: device, error } = await db.from("devices").select("id, shop_id").eq("user_id", data.user.id).is("revoked_at", null).maybeSingle();
  if (error) return Response.json({ error: "Could not check the PC. Try again in a minute." }, { status: 503 });
  if (!device) return Response.json({ error: "This login is not a paired shop PC." }, { status: 403 });
  return { db, deviceId: device.id, shopId: device.shop_id };
}
