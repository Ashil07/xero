import { APP_NAME } from "@print-shop/shared";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="text-2xl font-semibold">{APP_NAME}</h1>
      <p className="mt-2">Scan the QR code at your print shop to start an order.</p>
    </main>
  );
}
