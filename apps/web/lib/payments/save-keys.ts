import "server-only";
import { randomBytes } from "node:crypto";
import type { PaymentKeys } from "../payment-keys";
import { serverDb } from "../server-db";
import { accountId } from "./accounts";
import { Razorpay } from "./razorpay";
import { encrypt, keyName } from "./secrets";

export type SaveKeysResult = "saved" | "wrong_keys" | "other_account" | "changed";

/**
 * Checks the keys with Razorpay, then saves them encrypted. The caller has checked that this is the shop's owner.
 * Once the shop has an online payment, only keys of the same Razorpay account are taken, because its refunds
 * and late payments can only be reached there. Throws if Razorpay or the database did not answer.
 */
export async function saveKeys(shopId: string, { keyId, keySecret }: PaymentKeys): Promise<SaveKeysResult> {
  const razorpay = new Razorpay({ keyId, keySecret, webhookSecret: "" });
  if (!(await razorpay.acceptsKeys())) return "wrong_keys";

  const db = serverDb();
  const saved = await db.from("shop_payment_accounts").select("id, key_id_encrypted").eq("shop_id", shopId).eq("provider", "razorpay").maybeSingle();
  if (saved.error) throw new Error(`Could not read the shop's payment account (${saved.error.code}).`);
  // Not only paid ones: a customer may be paying right now. "order_" leaves out pretend payments of our test scripts.
  const latest = await db
    .from("payments")
    .select("provider_order_id, orders!inner (shop_id)")
    .eq("orders.shop_id", shopId)
    .eq("provider", "razorpay")
    .like("provider_order_id", "order\\_%")
    .order("created_at", { ascending: false })
    .limit(1);
  if (latest.error) throw new Error(`Could not read the shop's payments (${latest.error.code}).`);
  const [payment] = latest.data;
  if (payment && !(await razorpay.ownsOrder(payment.provider_order_id as string))) return "other_account";

  const keys = { key_id_encrypted: encrypt(keyId, keyName(shopId, "key_id")), key_secret_encrypted: encrypt(keySecret, keyName(shopId, "key_secret")) };
  if (saved.data) {
    // Only if nobody else saved keys since we looked.
    const { data, error } = await db.from("shop_payment_accounts").update(keys).eq("id", saved.data.id).eq("key_id_encrypted", saved.data.key_id_encrypted).select("id");
    if (error) throw new Error(`Could not save the payment keys (${error.code}).`);
    return data.length === 1 ? "saved" : "changed";
  }
  const { error } = await db
    .from("shop_payment_accounts")
    .insert({ shop_id: shopId, provider: "razorpay", ...keys, webhook_secret_encrypted: encrypt(newSecret(), keyName(shopId, "webhook_secret")) });
  if (error?.code === "23505") return "changed";
  if (error) throw new Error(`Could not save the payment keys (${error.code}).`);
  return "saved";
}

/** Makes a new webhook secret, which replaces the last one. It is given back this once. Null if the shop has no keys yet. */
export async function newWebhookSecret(shopId: string): Promise<string | null> {
  const id = await accountId(shopId);
  if (!id) return null;
  const secret = newSecret();
  const { error } = await serverDb().from("shop_payment_accounts").update({ webhook_secret_encrypted: encrypt(secret, keyName(shopId, "webhook_secret")) }).eq("id", id);
  if (error) throw new Error(`Could not save the webhook secret (${error.code}).`);
  return secret;
}

const newSecret = () => randomBytes(32).toString("hex");
