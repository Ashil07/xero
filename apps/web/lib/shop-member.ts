import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { memberDb } from "./shop-auth";
import { checkAccess, readMember, REFUSALS, type Member, type Need, type Refusal } from "./shop-access";

type Checked = { ok: true; db: SupabaseClient; member: Member } | { ok: false; refusal: Refusal };

/** Asks Supabase who is signed in, then which shop they belong to and their role. Asked once for each request, never kept for the next one. */
const checkMember = cache(async (need: Need): Promise<Checked> => {
  const db = await memberDb();
  // getUser asks the login server, so a forged or cancelled login is not accepted.
  const { data } = await db.auth.getUser();
  if (!data.user) return { ok: false, refusal: "signed-out" };

  // For now each login belongs to one shop. If there are more, the oldest one is used.
  const { data: rows, error } = await db
    .from("shop_members")
    .select("role, shop_id, shops (name, slug)")
    .eq("user_id", data.user.id)
    .order("created_at")
    .limit(1);
  if (error) throw new Error(`Could not read the shop membership (${error.code}).`);

  const member = readMember(rows);
  const refusal = checkAccess(true, member, need);
  if (refusal || !member) return { ok: false, refusal: refusal ?? "not-member" };
  return { ok: true, db, member };
});

/** For pages. Anyone who may not see the page is sent somewhere that says why. */
export async function pageMember(need: Need): Promise<{ db: SupabaseClient; member: Member }> {
  const checked = await checkMember(need);
  if (checked.ok) return checked;
  if (checked.refusal === "owner-only") redirect("/shop?refused=owner-only");
  if (checked.refusal === "not-member") redirect("/shop/login?refused=not-member");
  redirect("/shop/login");
}

/** For saves. Anyone who may not save gets an error answer instead of the database. */
export async function saveMember(need: Need): Promise<{ db: SupabaseClient; member: Member } | Response> {
  const checked = await checkMember(need);
  if (checked.ok) return checked;
  const { status, message } = REFUSALS[checked.refusal];
  return Response.json({ error: message }, { status });
}
