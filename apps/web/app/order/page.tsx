import type { Metadata } from "next";
import { APP_NAME } from "@print-shop/shared";
import { OrderStatus } from "./order-status";

export const metadata: Metadata = { title: `Your order | ${APP_NAME}`, robots: { index: false } };

export default function OrderPage() {
  return (
    <main className="mx-auto min-h-dvh max-w-md">
      <OrderStatus />
    </main>
  );
}
