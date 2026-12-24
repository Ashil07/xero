import type { ShopStatus } from "@/lib/shop-status";

export function ShopStatusLines({ status }: { status: ShopStatus }) {
  return (
    <section aria-label="Shop status" aria-live="polite" className="border-b border-rule px-5 py-4">
      <ul className="space-y-1 font-medium">
        <Line good={status.open}>{status.hoursLabel}</Line>
        <Line good={status.online}>{status.online ? "Shop computer is online" : "Shop computer is offline"}</Line>
      </ul>
      {(!status.open || !status.online) && (
        <p className="mt-2 text-sm text-quiet">
          {status.open
            ? "Printing will wait until it is back online. You can still order now."
            : "You can see the price now, and order when the shop opens."}
        </p>
      )}
    </section>
  );
}

function Line({ good, children }: { good: boolean; children: React.ReactNode }) {
  return (
    <li className={`flex items-center gap-2 ${good ? "text-good" : "text-warn"}`}>
      <span aria-hidden className={`size-2.5 rounded-full border-2 border-current ${good ? "bg-current" : ""}`} />
      {children}
    </li>
  );
}
