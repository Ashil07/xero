import type { PaymentTicket } from "./payments/start";
import { ORDER_TOKEN_HEADER, type UploadProblem } from "./upload-api";

const SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";
const NOT_OPENED = "The payment window did not open. You have not paid anything. Check your internet, then try again.";

type CheckoutOptions = {
  key: string;
  order_id: string;
  amount: number;
  currency: "INR";
  name: string;
  /** In seconds. The window closes by itself after this. */
  timeout: number;
  theme: { color: string };
  handler: () => void;
  modal: { ondismiss: () => void; confirm_close: boolean };
};
declare global {
  interface Window {
    Razorpay?: new (options: CheckoutOptions) => { open: () => void };
  }
}

/** problem: a message for the customer, or null. The server finds out by itself whether they paid. */
export type CheckoutResult = { problem: string | null };

/** Opens Razorpay's payment window, and waits until the customer has paid or closed it. */
export async function openCheckout(token: string): Promise<CheckoutResult> {
  let ticket: PaymentTicket | null;
  try {
    const [response] = await Promise.all([
      fetch("/api/orders/pay", { method: "POST", headers: { [ORDER_TOKEN_HEADER]: token }, signal: AbortSignal.timeout(30_000) }),
      loadScript(),
    ]);
    if (!response.ok) return { problem: ((await response.json()) as UploadProblem).message };
    ({ ticket } = (await response.json()) as { ticket: PaymentTicket | null });
  } catch {
    return { problem: NOT_OPENED };
  }
  if (!ticket) return { problem: null }; // Paid already, or the time is over. The status says which.

  const { key, orderId, amountPaise, shopName, secondsLeft } = ticket;
  await new Promise<void>((done) => {
    new window.Razorpay!({
      key,
      order_id: orderId,
      amount: amountPaise,
      currency: "INR",
      name: shopName,
      timeout: secondsLeft,
      theme: { color: "#17409a" },
      handler: () => done(),
      modal: { ondismiss: () => done(), confirm_close: true },
    }).open();
  });
  return { problem: null };
}

/** Only loaded when someone pays, so the page stays small on slow internet. */
function loadScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.onload = () => (window.Razorpay ? resolve() : reject(new Error("not loaded")));
    script.onerror = () => {
      script.remove(); // So that the next try loads it again.
      reject(new Error("not loaded"));
    };
    document.head.append(script);
  });
}
