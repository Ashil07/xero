import { readSave } from "@/lib/save-request";
import { serverDb } from "@/lib/server-db";
import { saveMember } from "@/lib/shop-member";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The owner removes a PC, or cancels a code that was not used yet.
 * The PC's login stops working at once: first the database stops trusting it, then the login itself is deleted.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const save = await readSave(request);
  if (save instanceof Response) return save;
  const who = await saveMember("owner");
  if (who instanceof Response) return who;

  const { id } = await params;
  const notFound = Response.json({ error: "This PC is not part of your shop, or it was removed already. Reload the page." }, { status: 404 });
  if (!UUID.test(id)) return notFound;

  const db = serverDb();
  const { data, error } = await db
    .from("devices")
    .update({ revoked_at: new Date().toISOString(), pairing_code_hash: null, pairing_expires_at: null })
    .eq("id", id)
    .eq("shop_id", who.member.shopId)
    .is("revoked_at", null)
    .select("user_id");
  if (error) return Response.json({ error: "Not removed. Check the internet connection, reload the page and try again." }, { status: 503 });
  if (data.length !== 1) return notFound;

  const warnings: string[] = [];
  // A job the PC was printing can no longer be reported, so it becomes unsure, like after a crash.
  const stopped = await db.rpc("stop_removed_pc", { p_device_id: id });
  if (stopped.error) warnings.push("Its last job could not be marked unsure: check the paper of any order still shown as printing.");

  const userId = data[0]!.user_id as string | null;
  if (userId) {
    // The PC is already refused by the database. Deleting its login also ends any session it still holds.
    const deleted = await db.auth.admin.deleteUser(userId);
    if (deleted.error) warnings.push("Its old login could not be deleted, but it can no longer see the shop.");
  }
  const warning = warnings.length ? `The PC is removed. ${warnings.join(" ")}` : undefined;
  return Response.json({ removed: true, ...(warning ? { warning } : {}) }, { headers: { "cache-control": "no-store" } });
}
