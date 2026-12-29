import "server-only";
import { serverDb } from "../server-db";
import type { PaymentProvider } from "./provider";
import { Razorpay } from "./razorpay";
import { decrypt, keyName } from "./secrets";

/** The shop's own payment account. Null if it has none. */
export const providerForShop = async (shopId: string) => (await load("shop_id", shopId))?.provider ?? null;

/** The account that a webhook address belongs to. */
export const accountById = (id: string) => load("id", id);

export const takesOnlinePayment = async (shopId: string): Promise<boolean> => (await accountId(shopId)) !== null;

/** Which account the shop has, for its webhook address. Null if it has none. Reads no keys. */
export async function accountId(shopId: string): Promise<string | null> {
  const { data, error } = await serverDb().from("shop_payment_accounts").select("id").eq("shop_id", shopId).eq("provider", "razorpay").maybeSingle();
  if (error) throw new Error(`Could not read the shop's payment account (${error.code}).`);
  return (data?.id as string | undefined) ?? null;
}

async function load(column: "id" | "shop_id", value: string): Promise<{ shopId: string; provider: PaymentProvider } | null> {
  const { data, error } = await serverDb()
    .from("shop_payment_accounts")
    .select("shop_id, key_id_encrypted, key_secret_encrypted, webhook_secret_encrypted")
    .eq(column, value)
    .eq("provider", "razorpay")
    .maybeSingle();
  if (error) throw new Error(`Could not read the shop's payment account (${error.code}).`);
  if (!data) return null;
  const shopId = data.shop_id as string;
  const provider = new Razorpay({
    keyId: decrypt(data.key_id_encrypted, keyName(shopId, "key_id")),
    keySecret: decrypt(data.key_secret_encrypted, keyName(shopId, "key_secret")),
    webhookSecret: decrypt(data.webhook_secret_encrypted, keyName(shopId, "webhook_secret")),
  });
  return { shopId, provider };
}
