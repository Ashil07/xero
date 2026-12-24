import { isFinished, type OrderView } from "./order-view";
import { forgetOrder } from "./placed-orders";
import { ORDER_TOKEN_HEADER } from "./upload-api";

const REFRESH_MS = 5_000;
/** How often the server is told to ask Razorpay while a payment is awaited. A webhook is usually faster. */
const CHECK_PAYMENT_MS = 15_000;

/** order is null while loading. fresh is false when the last answer did not come through. */
export type Followed = { order: OrderView | "missing" | null; fresh: boolean };
const NOTHING: Followed = { order: null, fresh: true };

/** Keeps one order's status up to date while the page is open. */
export class OrderFollower {
  private snapshot = NOTHING;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private asking = false;
  private lastCheck = 0;

  constructor(private readonly token: string) {}

  readonly getSnapshot = () => this.snapshot;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.start();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.stop();
    };
  };

  /** Asks Razorpay at the next refresh, which is now. For when the payment window closes. */
  checkPayment(): void {
    this.lastCheck = 0;
    void this.refresh();
  }

  private start(): void {
    void this.refresh();
    this.timer = setInterval(this.refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", this.refresh);
    window.addEventListener("online", this.refresh);
  }

  private stop(): void {
    clearInterval(this.timer);
    document.removeEventListener("visibilitychange", this.refresh);
    window.removeEventListener("online", this.refresh);
  }

  private readonly refresh = async (): Promise<void> => {
    const { order } = this.snapshot;
    const done = order === "missing" || (order !== null && isFinished(order.stage));
    if (document.hidden || done || this.asking || !this.token) {
      if (!this.token && order === null) this.set({ order: "missing", fresh: true });
      return;
    }
    this.asking = true;
    const waitsForPayment = order !== null && order.stage === "awaiting_payment";
    const check = waitsForPayment && Date.now() - this.lastCheck > CHECK_PAYMENT_MS;
    if (check) this.lastCheck = Date.now();
    try {
      const response = await fetch(check ? "/api/orders/check-payment" : "/api/orders/status", {
        method: check ? "POST" : "GET",
        headers: { [ORDER_TOKEN_HEADER]: this.token },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok && response.status !== 404) throw new Error("no answer");
      const next = response.ok ? ((await response.json()) as OrderView) : "missing";
      if (next === "missing" || isFinished(next.stage)) forgetOrder(this.token);
      this.set({ order: next, fresh: true });
    } catch {
      this.set({ ...this.snapshot, fresh: false }); // Tries again by itself.
    } finally {
      this.asking = false;
    }
  };

  private set(snapshot: Followed): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}
