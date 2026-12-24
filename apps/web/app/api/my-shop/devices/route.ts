import { hashPairingCode, newPairingCode, PAIRING_MINUTES, readDeviceName, readPairingCode } from "@/lib/pairing";
import { notSaved, readSave } from "@/lib/save-request";
import { serverDb } from "@/lib/server-db";
import { saveMember } from "@/lib/shop-member";

/**
 * The owner makes a one-time code to pair a new PC. The code is shown once and only its hash is saved.
 * Shop members cannot add devices themselves, so this uses the server's key after checking the owner.
 */
export async function POST(request: Request) {
  const save = await readSave(request);
  if (save instanceof Response) return save;
  const who = await saveMember("owner");
  if (who instanceof Response) return who;

  const name = readDeviceName((save.body as { name?: unknown } | null)?.name);
  if (!name.ok) return Response.json({ error: name.error }, { status: 400 });

  const db = serverDb();
  const now = new Date();
  // Codes that ran out without being used leave an empty row behind. Tidy them up.
  const tidy = await db
    .from("devices")
    .delete()
    .eq("shop_id", who.member.shopId)
    .is("paired_at", null)
    .lt("pairing_expires_at", now.toISOString());
  if (tidy.error) return notSaved();

  const code = newPairingCode();
  const expiresAt = new Date(now.getTime() + PAIRING_MINUTES * 60_000).toISOString();
  const { error } = await db.from("devices").insert({
    shop_id: who.member.shopId,
    name: name.name,
    pairing_code_hash: hashPairingCode(readPairingCode(code)!),
    pairing_expires_at: expiresAt,
  });
  if (error) return notSaved();

  return Response.json({ code, expiresAt }, { headers: { "cache-control": "no-store" } });
}
