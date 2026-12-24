import type { SupabaseClient } from "@supabase/supabase-js";
import { REFUSALS } from "@/lib/shop-access";
import { readSave } from "@/lib/save-request";
import { saveMember } from "@/lib/shop-member";
import { parseRates, type RateRow } from "@/lib/shop-rates";

const PART_SAVED = "Some rates may not have saved. Reload the page to see the saved rates, then try again.";

/** Saves the signed-in owner's rates. Staff and other logins are refused here, and again by the database. */
export async function POST(request: Request) {
  const save = await readSave(request);
  if (save instanceof Response) return save;
  const who = await saveMember("owner");
  if (who instanceof Response) return who;

  const rates = parseRates(save.body);
  if (!rates.ok) return Response.json({ error: rates.error }, { status: 400 });

  // One rate at a time, because the database lets a member change a price but not upsert a whole row.
  for (const rate of rates.value.save) {
    const result = await saveRate(who.db, who.member.shopId, rate);
    if (result === "refused") return Response.json({ error: REFUSALS["owner-only"].message }, { status: 403 });
    if (result === "failed") return Response.json({ error: PART_SAVED }, { status: 503 });
  }
  for (const { kind, sides } of rates.value.remove) {
    const { error } = await who.db.from("rates").delete().eq("shop_id", who.member.shopId).eq("kind", kind).eq("sides", sides);
    if (error) return Response.json({ error: PART_SAVED }, { status: 503 });
  }
  return Response.json({ saved: true });
}

/** Changes the price if the rate exists, or adds it if not. */
async function saveRate(db: SupabaseClient, shopId: string, rate: RateRow): Promise<"saved" | "refused" | "failed"> {
  const update = () =>
    db.from("rates").update({ price_paise: rate.price_paise }).eq("shop_id", shopId).eq("kind", rate.kind).eq("sides", rate.sides).select("kind");

  const updated = await update();
  if (updated.error) return "failed";
  if (updated.data.length === 1) return "saved";

  const inserted = await db.from("rates").insert({ shop_id: shopId, ...rate });
  if (!inserted.error) return "saved";
  // 42501: the database refused it, so this login is not the owner.
  if (inserted.error.code === "42501") return "refused";
  // 23505: another tab added the same rate a moment ago, so change it instead.
  if (inserted.error.code === "23505") {
    const again = await update();
    return !again.error && again.data.length === 1 ? "saved" : "failed";
  }
  return "failed";
}
