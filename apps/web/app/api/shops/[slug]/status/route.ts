import { findShop } from "@/lib/shops";

/** The shop page asks for this every minute. */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const shop = await findShop((await params).slug);
  if (!shop) return Response.json({ message: "Shop not found." }, { status: 404 });
  return Response.json(shop.status, { headers: { "cache-control": "no-store" } });
}
