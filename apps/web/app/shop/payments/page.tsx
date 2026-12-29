import type { Metadata } from "next";
import { headers } from "next/headers";
import { APP_NAME } from "@print-shop/shared";
import { accountId } from "@/lib/payments/accounts";
import { pageMember } from "@/lib/shop-member";
import { webhookAddress } from "@/lib/webhook-address";
import { ShopFrame } from "../shop-frame";
import { KeysForm } from "./keys-form";
import { WebhookStep } from "./webhook-step";

export const metadata: Metadata = { title: `Online payments | ${APP_NAME}` };

export default async function PaymentsPage() {
  const { member } = await pageMember("owner");
  const account = await accountId(member.shopId);
  const requestHeaders = await headers();
  const openedOn = `${requestHeaders.get("x-forwarded-proto") ?? "http"}://${requestHeaders.get("host")}`;
  const address = account && webhookAddress(process.env.NEXT_PUBLIC_SITE_URL, openedOn, account);

  return (
    <ShopFrame member={member}>
      <h1 className="text-2xl font-bold">Online payments</h1>
      <p className="mt-1 text-quiet">Customers pay straight into your own Razorpay account. The money never goes through us.</p>
      <p className="mt-4 text-lg font-bold">
        {account ? <span className="text-good">Online payments are on, in test mode. No real money moves.</span> : "Online payments are off. Customers can pay cash only."}
      </p>
      <KeysForm saved={account !== null} />
      {address && <WebhookStep address={address} />}
    </ShopFrame>
  );
}
