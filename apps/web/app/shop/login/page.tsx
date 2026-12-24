import type { Metadata } from "next";
import { APP_NAME } from "@print-shop/shared";
import { REFUSALS } from "@/lib/shop-access";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: `Shop login | ${APP_NAME}` };

type Props = { searchParams: Promise<{ refused?: string }> };

export default async function LoginPage({ searchParams }: Props) {
  const { refused } = await searchParams;

  return (
    <main className="mx-auto max-w-sm p-6">
      <h1 className="text-2xl font-semibold">Shop login</h1>
      <p className="mt-2 text-quiet">For shop owners and staff. Customers do not need to log in.</p>
      {refused === "not-member" && (
        <p role="alert" className="mt-4 rounded border border-warn p-3 text-warn">
          {REFUSALS["not-member"].message}
        </p>
      )}
      <LoginForm />
    </main>
  );
}
