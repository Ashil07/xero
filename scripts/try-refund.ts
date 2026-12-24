// Refunds the newest printed online order of the local sample shop, as its owner, then runs the payment check once.
// "pnpm dev" must be running. The shop's dashboard will get a button for this.
import { fileURLToPath } from "node:url";
import { loginAs, must } from "./local.ts";
import { SAMPLE_SHOP } from "./seed.ts";

process.loadEnvFile(fileURLToPath(new URL("../apps/web/.env.local", import.meta.url)));
const owner = await loginAs("owner");
const [order] = must(
  await owner
    .from("orders")
    .select("id, order_number, payments!inner (provider_order_id)")
    .eq("shop_id", SAMPLE_SHOP.id)
    .like("payments.provider_order_id", "order_%") // Not the pretend payments of our order-flow test.
    .in("stage", ["printed", "collected"])
    .eq("refund_status", "none")
    .order("order_number", { ascending: false })
    .limit(1),
);
if (order) {
  const { error } = await owner.rpc("refund_order", { p_order_id: order.id, p_reason: "trying a refund" });
  if (error) throw new Error(error.message);
  console.log(`Order ${order.order_number} is to be refunded.`);
} else {
  console.log("No printed online order without a refund. Only checking the payments.");
}
await owner.auth.signOut({ scope: "local" });

const response = await fetch("http://localhost:3000/api/cron/payments", {
  method: "POST",
  headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
});
if (!response.ok) throw new Error(`The payment check failed (${response.status}). Restart "pnpm dev" if you just ran "pnpm env:local".`);
console.log("Payment check:", await response.json());
