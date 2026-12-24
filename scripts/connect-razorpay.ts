// Saves your Razorpay TEST keys for the local sample shop, encrypted like the real ones will be.
// First put RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in apps/web/.env.local.
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { encrypt, keyName } from "../apps/web/lib/payments/secrets.ts";
import { must, serverClient } from "./local.ts";
import { SAMPLE_SHOP } from "./seed.ts";

process.loadEnvFile(fileURLToPath(new URL("../apps/web/.env.local", import.meta.url)));
const { RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret, RAZORPAY_WEBHOOK_SECRET: webhookSecret } = process.env;
if (!keyId || !keySecret) throw new Error("Put RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in apps/web/.env.local first.");
if (!keyId.startsWith("rzp_test_")) throw new Error("Use test mode keys. They start with rzp_test_.");

const save = (field: Parameters<typeof keyName>[1], value: string) => encrypt(value, keyName(SAMPLE_SHOP.id, field));
const [account] = must(
  await serverClient()
    .from("shop_payment_accounts")
    .upsert(
      {
        shop_id: SAMPLE_SHOP.id,
        provider: "razorpay",
        key_id_encrypted: save("key_id", keyId),
        key_secret_encrypted: save("key_secret", keySecret),
        // Without a webhook, a random secret means that nothing can pretend to be one.
        webhook_secret_encrypted: save("webhook_secret", webhookSecret || randomBytes(32).toString("hex")),
      },
      { onConflict: "shop_id,provider" },
    )
    .select("id"),
);
console.log("The sample shop now takes online payments in test mode.");
console.log(`Its webhook address is /api/webhooks/razorpay/${account!.id}, for the events payment.captured and order.paid.`);
