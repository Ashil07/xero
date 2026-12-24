import { findShop } from "@/lib/shops";
import type { ShopNow } from "@/lib/shop-status";

/** The shop page asks for this every minute. */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const shop = await findShop((await params).slug);
  if (!shop) return Response.json({ message: "Shop not found." }, { status: 404 });
  const { status, options, cashProblem, onlinePay } = shop;
  return Response.json({ status, options, cashProblem, onlinePay } satisfies ShopNow, { headers: { "cache-control": "no-store" } });
}
