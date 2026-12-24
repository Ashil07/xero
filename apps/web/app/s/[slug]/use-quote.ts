import { useEffect, useState } from "react";
import type { OrderSettings, Result } from "@print-shop/shared";
import type { PlaceAnswer } from "@/lib/place-order";
import type { QuoteAnswer } from "@/lib/quote";
import type { PayMethod } from "@/lib/shop-check";
import type { ShopOptions } from "@/lib/shop-options";
import type { UploadQueue } from "@/lib/upload-queue";

/** Waits a moment, so that typing does not ask for a price at every letter. */
const PAUSE_MS = 400;
/** Making the PDF of a large order takes longer than other requests. */
const PLACE_TIMEOUT_MS = 90_000;

/** working: the order is being placed. changed: the price is not the one that was shown. */
export type OrderStep = "choosing" | "working" | "changed" | { error: string };

/** Asks the server for the price after every change, and places the order. Null while there is no answer for these settings yet. */
export function useQuote(queue: UploadQueue, files: string[] | null, settings: OrderSettings | null, options: ShopOptions, onPlaced: (method: PayMethod) => void) {
  const [answer, setAnswer] = useState<{ key: string; result: Result<QuoteAnswer> } | null>(null);
  const [asked, setAsked] = useState(0);
  // The options are here because a printer going off or on can change the answer.
  const key = files && settings ? JSON.stringify({ body: { files, settings }, options, asked }) : null;

  useEffect(() => {
    if (!key) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      const { body } = JSON.parse(key) as { body: object };
      const result = await queue.ask<QuoteAnswer>("/api/orders/price", body, stop.signal);
      if (result && !stop.signal.aborted) setAnswer({ key, result });
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [key, queue]);

  const result = answer?.key === key ? answer.result : null;
  // Belongs to one set of choices. After any change the customer taps again.
  const [progress, setProgress] = useState<{ key: string; step: OrderStep } | null>(null);
  const place = async (method: PayMethod) => {
    if (!key || !result?.ok) return;
    setProgress({ key, step: "working" });
    const { body } = JSON.parse(key) as { body: object };
    const seen = { ...body, totalPaise: result.value.totalPaise };
    const placed = await queue.ask<PlaceAnswer>(`/api/orders/${method}`, seen, new AbortController().signal, PLACE_TIMEOUT_MS);
    if (!placed) return;
    // Even if a setting was changed meanwhile, because the order is locked now.
    if (placed.ok && placed.value.placed) return onPlaced(method);
    const { quote } = placed.ok ? (placed.value as Extract<PlaceAnswer, { placed: false }>) : { quote: null };
    if (quote) setAnswer((current) => (current?.key === key ? { key, result: { ok: true, value: quote } } : current));
    const step = placed.ok ? "changed" : { error: placed.error };
    setProgress((current) => (current?.key === key ? { key, step } : current));
  };

  return { result, askAgain: () => setAsked(asked + 1), step: progress?.key === key ? progress.step : ("choosing" as const), place };
}
