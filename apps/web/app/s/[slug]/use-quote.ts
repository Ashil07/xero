import { useEffect, useState } from "react";
import type { OrderSettings, Result } from "@print-shop/shared";
import type { Quote } from "@/lib/quote";
import type { ShopOptions } from "@/lib/shop-options";
import type { UploadQueue } from "@/lib/upload-queue";

/** Waits a moment, so that typing does not ask for a price at every letter. */
const PAUSE_MS = 400;
/** Making the PDF of a large order takes longer than other requests. */
const PREPARE_TIMEOUT_MS = 90_000;

/** working: the final PDF is being made. changed: the price is not the one that was shown. */
export type OrderStep = "choosing" | "working" | "ready" | "changed" | { error: string };

/** Asks the server for the price after every change. Null while there is no answer for these settings yet. */
export function useQuote(queue: UploadQueue, files: string[] | null, settings: OrderSettings | null, options: ShopOptions) {
  const [answer, setAnswer] = useState<{ key: string; result: Result<Quote> } | null>(null);
  const [asked, setAsked] = useState(0);
  // The options are here because a printer going off or on can change the answer.
  const key = files && settings ? JSON.stringify({ body: { files, settings }, options, asked }) : null;

  useEffect(() => {
    if (!key) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      const { body } = JSON.parse(key) as { body: object };
      const result = await queue.ask<Quote>("/api/orders/price", body, stop.signal);
      if (result && !stop.signal.aborted) setAnswer({ key, result });
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [key, queue]);

  const result = answer?.key === key ? answer.result : null;
  // Belongs to one set of choices. After any change the customer continues again.
  const [progress, setProgress] = useState<{ key: string; step: OrderStep } | null>(null);
  const proceed = async () => {
    if (!key || !result?.ok) return;
    setProgress({ key, step: "working" });
    const { body } = JSON.parse(key) as { body: object };
    const saved = await queue.ask<Quote>("/api/orders/prepare", body, new AbortController().signal, PREPARE_TIMEOUT_MS);
    if (!saved) return;
    if (saved.ok) setAnswer((current) => (current?.key === key ? { key, result: saved } : current));
    const step = !saved.ok ? { error: saved.error } : saved.value.totalPaise === result.value.totalPaise ? "ready" : "changed";
    setProgress((current) => (current?.key === key ? { key, step } : current));
  };

  return { result, askAgain: () => setAsked(asked + 1), step: progress?.key === key ? progress.step : ("choosing" as const), proceed };
}
