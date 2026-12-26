import { rupees } from "@/lib/money";
import { pickupAdvice, readPickupCode } from "@/lib/pickup";
import { saveMember } from "@/lib/shop-member";

const noStore = { "cache-control": "no-store" };

/**
 * Finds the shop's order for a pickup code the customer shows at the counter. Owner or staff.
 * Finished orders are found too, so the shop can return money to a customer who shows their code.
 */
export async function GET(request: Request) {
  const who = await saveMember("member");
  if (who instanceof Response) return who;
  const code = readPickupCode(new URL(request.url).searchParams.get("code"));
  if (!code) return Response.json({ error: "A pickup code is 4 letters and numbers, like K7P4." }, { status: 400, headers: noStore });

  const { data, error } = await who.db
    .from("orders")
    .select("id, order_number, stage, sheet_count, total_paise, refund_status, settings")
    .eq("shop_id", who.member.shopId)
    .eq("pickup_code", code)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) return Response.json({ error: "Could not look for the order. Check the internet connection and try again." }, { status: 503, headers: noStore });
  // An order still going comes first. Codes are unique among those, and only finished orders can share one.
  const order = data.find((row) => !["collected", "cancelled", "expired"].includes(row.stage)) ?? data[0];
  if (!order) return Response.json({ error: `No order has the code ${code}. Check it with the customer.` }, { status: 404, headers: noStore });

  return Response.json(
    {
      id: order.id,
      number: order.order_number,
      code,
      stage: order.stage,
      sheets: order.sheet_count,
      copies: (order.settings as { copies?: number } | null)?.copies ?? 1,
      total: rupees(order.total_paise),
      advice: pickupAdvice(order.stage, order.refund_status),
      canCollect: order.stage === "printed",
    },
    { headers: noStore },
  );
}
