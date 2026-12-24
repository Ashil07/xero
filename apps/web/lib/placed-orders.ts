/** Remembers placed orders on this phone, so a closed page does not lose the pickup code. */
export type PlacedOrder = { token: string; at: number };

const KEY = "placed-orders";
const KEEP_MS = 2 * 24 * 60 * 60_000;
const NONE: PlacedOrder[] = [];
let last: { text: string | null; orders: PlacedOrder[] } = { text: null, orders: NONE };

type Saved = PlacedOrder & { shop: string };

function read(): Saved[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Saved[];
    return saved.filter((order) => Date.now() - order.at < KEEP_MS);
  } catch {
    return [];
  }
}
function write(orders: Saved[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(orders));
  } catch {
    // Some private windows have no storage. The status page itself still works.
  }
}

export const rememberOrder = (shop: string, token: string) => write([{ shop, token, at: Date.now() }, ...read()].slice(0, 10));
export const forgetOrder = (token: string) => write(read().filter((order) => order.token !== token));

/** The orders from this phone at one shop, newest first. The same list until something changes. */
export function placedOrders(shop: string): PlacedOrder[] {
  const orders = read().filter((order) => order.shop === shop);
  const text = JSON.stringify(orders);
  if (text !== last.text) last = { text, orders };
  return last.orders;
}
export const noPlacedOrders = () => NONE;

/** Coming back to the page, for example with the back button, reads the list again. */
export function subscribePlacedOrders(listener: () => void): () => void {
  window.addEventListener("pageshow", listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener("pageshow", listener);
    window.removeEventListener("storage", listener);
  };
}

/** The private part comes after "#", because browsers never send that to a server. */
export const statusLink = (token: string) => `/order#${token}`;
