"use client";

import { useEffect, useState } from "react";
import type { ShopStatus } from "@/lib/shop-status";

const REFRESH_MS = 60_000;

/**
 * Keeps the status fresh while the page is open. It asks for the status only: refreshing the whole
 * page could reload it when the internet is down, which would stop an upload.
 */
export function ShopStatusLines({ slug, initial }: { slug: string; initial: ShopStatus }) {
  const [status, setStatus] = useState(initial);

  useEffect(() => {
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch(`/api/shops/${slug}/status`);
        if (response.ok) setStatus(await response.json());
      } catch {
        // No internet. The last known status stays, and the next refresh tries again.
      }
    };
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [slug]);

  return (
    <section aria-label="Shop status" aria-live="polite" className="border-b border-rule px-5 py-4">
      <ul className="space-y-1 font-medium">
        <Line good={status.open}>{status.hoursLabel}</Line>
        <Line good={status.online}>{status.online ? "Shop computer is online" : "Shop computer is offline"}</Line>
      </ul>
      {(!status.open || !status.online) && (
        <p className="mt-2 text-sm text-quiet">
          {status.open ? "Printing will wait until it is back online." : "Printing will wait until the shop opens."} You can
          still upload your files now.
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
