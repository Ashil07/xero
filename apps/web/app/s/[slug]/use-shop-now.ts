import { useEffect, useState } from "react";
import type { ShopNow } from "@/lib/shop-status";

const REFRESH_MS = 60_000;

/**
 * Keeps the shop's status and options fresh while the page is open. It asks for these only:
 * refreshing the whole page could reload it when the internet is down, which would stop an upload.
 */
export function useShopNow(slug: string, initial: ShopNow): ShopNow {
  const [now, setNow] = useState(initial);

  useEffect(() => {
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch(`/api/shops/${slug}/status`);
        if (response.ok) setNow(await response.json());
      } catch {
        // No internet. The last known answer stays, and the next refresh tries again.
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

  return now;
}
