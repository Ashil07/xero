import { useMemo, useSyncExternalStore } from "react";
import { OrderFollower } from "@/lib/order-follower";

const HIDDEN_KEY = "open-order";

/**
 * Takes the private part out of the address while Razorpay's script is on the page, because such
 * scripts may report the address they run on. The tab still remembers it for a reload.
 */
export function hideLink(token: string): void {
  try {
    sessionStorage.setItem(HIDDEN_KEY, token);
  } catch {
    return; // No storage, so a reload would lose the order. Keep the link.
  }
  window.history.replaceState(null, "", "/order");
}

function readToken(): string {
  const inLink = window.location.hash.slice(1);
  if (inLink) return inLink;
  try {
    return sessionStorage.getItem(HIDDEN_KEY) ?? "";
  } catch {
    return "";
  }
}

function subscribeLink(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

/** Follows the order in the page's link. */
export function useOrder() {
  // Null on the server, which never sees the link.
  const token = useSyncExternalStore(subscribeLink, readToken, () => null);
  const follower = useMemo(() => (token === null ? null : new OrderFollower(token)), [token]);
  const { order, fresh } = useSyncExternalStore(
    follower?.subscribe ?? noSubscribe,
    follower?.getSnapshot ?? nothing,
    nothing,
  );
  return { token, order, fresh, checkPayment: () => follower?.checkPayment() };
}

const NOTHING = { order: null, fresh: true };
const nothing = () => NOTHING;
const noSubscribe = () => () => {};
