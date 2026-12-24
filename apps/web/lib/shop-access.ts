// Who may open which shop page or save which setting. No database here, so it is easy to test.

export type Role = "owner" | "staff";
export type Member = { shopId: string; shopName: string; shopSlug: string; role: Role };

/** "member" means owner or staff. "owner" means the owner only. */
export type Need = "member" | "owner";
export type Refusal = "signed-out" | "not-member" | "owner-only";

export const REFUSALS: Record<Refusal, { status: number; message: string }> = {
  "signed-out": { status: 401, message: "You are signed out. Sign in again, then try once more." },
  "not-member": { status: 403, message: "This login is not part of a shop. Ask the shop owner to add you." },
  "owner-only": { status: 403, message: "Only the shop owner can change this." },
};

/** Returns why someone is refused, or null if they may go ahead. */
export function checkAccess(signedIn: boolean, member: Member | null, need: Need): Refusal | null {
  if (!signedIn) return "signed-out";
  if (!member) return "not-member";
  if (need === "owner" && member.role !== "owner") return "owner-only";
  return null;
}

/**
 * Reads the rows from: shop_members select "role, shop_id, shops (name, slug)".
 * Anything unexpected counts as not a member, so a surprise never gives more access.
 */
export function readMember(rows: unknown): Member | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const row = rows[0] as { role?: unknown; shop_id?: unknown; shops?: { name?: unknown; slug?: unknown } | null };
  if (row.role !== "owner" && row.role !== "staff") return null;
  if (typeof row.shop_id !== "string" || typeof row.shops?.name !== "string" || typeof row.shops.slug !== "string") return null;
  return { shopId: row.shop_id, shopName: row.shops.name, shopSlug: row.shops.slug, role: row.role };
}
