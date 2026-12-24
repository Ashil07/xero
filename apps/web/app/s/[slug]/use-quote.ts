import { useEffect, useState } from "react";
import type { OrderSettings, Result } from "@print-shop/shared";
import type { Quote } from "@/lib/quote";
import type { ShopOptions } from "@/lib/shop-options";
import type { UploadQueue } from "@/lib/upload-queue";

/** Waits a moment, so that typing does not ask for a price at every letter. */
const PAUSE_MS = 400;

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

  return { result: answer?.key === key ? answer.result : null, askAgain: () => setAsked(asked + 1) };
}
