import { notSaved, readSave } from "@/lib/save-request";
import { saveMember } from "@/lib/shop-member";
import { parseShopSettings, toShopRow } from "@/lib/shop-settings";
import { REFUSALS } from "@/lib/shop-access";

/** Saves the signed-in owner's shop settings. Staff and other logins are refused here, and again by the database. */
export async function POST(request: Request) {
  const save = await readSave(request);
  if (save instanceof Response) return save;
  const who = await saveMember("owner");
  if (who instanceof Response) return who;

  const settings = parseShopSettings(save.body);
  if (!settings.ok) return Response.json({ error: settings.error }, { status: 400 });

  const { data, error } = await who.db.from("shops").update(toShopRow(settings.value)).eq("id", who.member.shopId).select("id");
  if (error) return notSaved();
  // The database silently changes nothing for someone who is not the owner, so check that the row changed.
  if (data.length !== 1) return Response.json({ error: REFUSALS["owner-only"].message }, { status: 403 });
  return Response.json({ saved: true });
}
