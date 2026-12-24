import { useEffect, useState, useSyncExternalStore } from "react";
import { isFinished, type OrderView } from "@/lib/order-view";
import { forgetOrder } from "@/lib/placed-orders";
import { ORDER_TOKEN_HEADER } from "@/lib/upload-api";

const REFRESH_MS = 5_000;

function subscribeHash(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

type Answer = { token: string; order: OrderView | "missing" };

/**
 * Follows the order in the page's link. Null while loading. fresh is false when the last answer
 * did not come through, so what is shown may be old.
 */
export function useOrder(): { order: OrderView | "missing" | null; fresh: boolean } {
  const token = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    let done = false;
    let asking = false;
    const refresh = async () => {
      if (document.hidden || done || asking) return;
      asking = true;
      try {
        const response = await fetch("/api/orders/status", {
          headers: { [ORDER_TOKEN_HEADER]: token },
          signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok && response.status !== 404) throw new Error("no answer");
        const order = response.ok ? ((await response.json()) as OrderView) : "missing";
        if (stopped) return;
        done = order === "missing" || isFinished(order.stage);
        if (done) forgetOrder(token);
        setAnswer({ token, order });
        setFailed(false);
      } catch {
        if (!stopped) setFailed(true); // Tries again by itself.
      } finally {
        asking = false;
      }
    };
    void refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [token]);

  return { order: answer?.token === token ? answer.order : null, fresh: !failed };
}
