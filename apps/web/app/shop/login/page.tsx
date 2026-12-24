import type { Metadata } from "next";
import { APP_NAME } from "@print-shop/shared";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: `Shop login | ${APP_NAME}` };

export default function LoginPage() {
  return (
    <main className="mx-auto max-w-sm p-6">
      <h1 className="text-2xl font-semibold">Shop login</h1>
      <p className="mt-2 text-quiet">For shop owners and staff. Customers do not need to log in.</p>
      <LoginForm />
    </main>
  );
}
