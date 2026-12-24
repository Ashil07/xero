import { useSyncExternalStore } from "react";
import type { PriceLine, Result } from "@print-shop/shared";
import { rupees } from "@/lib/money";
import { waitText } from "@/lib/order-view";
import type { QuoteAnswer } from "@/lib/quote";
import type { OrderStep } from "./use-quote";
import { subscribeOnline } from "./online";

type Props = {
  /** Null while the server is working it out. */
  result: Result<QuoteAnswer> | null;
  /** Why there is nothing to work out yet, or null. */
  waitingFor: string | null;
  /** How many pages the preview shows. */
  pageCount: number;
  onRetry: () => void;
  step: OrderStep;
  /** Why cash orders are not possible now, or null. */
  cashProblem: string | null;
  onPayCash: () => void;
};

/** The price, always as the server worked it out. */
export function Total({ result, waitingFor, pageCount, onRetry, step, cashProblem, onPayCash }: Props) {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  return (
    <section className="border-t border-rule px-5 py-6" aria-labelledby="total-heading" aria-live="polite">
      <h2 id="total-heading" className="text-xl font-bold">Total</h2>
      <div className="mt-2 min-h-20">
        {waitingFor ? (
          <p className="text-quiet">{waitingFor}</p>
        ) : !result ? (
          <p className="text-quiet">{online ? "Working out the price…" : "No internet. The price will come by itself."}</p>
        ) : !result.ok ? (
          <>
            <p className="font-medium text-bad">{result.error}</p>
            <button type="button" onClick={onRetry} className="mt-3 min-h-12 rounded-md border-2 border-board px-5 font-semibold text-board">
              Try again
            </button>
          </>
        ) : result.value.pageCount !== pageCount ? (
          <p className="font-medium text-bad">One of your files opens differently here. Save it as a new PDF, then choose that one.</p>
        ) : (
          <>
            <p className="text-4xl font-bold tabular-nums">{rupees(result.value.totalPaise)}</p>
            <ul className="mt-2 text-quiet tabular-nums">
              {result.value.lines.map((line) => (
                <li key={line.kind + line.rate}>{lineText(line, result.value.lines)}</li>
              ))}
            </ul>
            <p className="mt-2 text-quiet">{waitText(result.value, true)}</p>
            <p className="mt-4 text-sm text-quiet">
              Check the preview first. If you choose a wrong setting, you pay for it. If the printer jams or prints badly, the shop
              prints it again for free.
            </p>
            {typeof step === "object" && <p className="mt-4 font-medium text-bad">{step.error}</p>}
            {step === "changed" && <p className="mt-4 font-medium text-warn">The price changed. Nothing is ordered yet. Check the new total first.</p>}
            {cashProblem ? (
              <p className="mt-4 font-medium text-warn">{cashProblem}</p>
            ) : (
              <button
                type="button"
                onClick={onPayCash}
                disabled={step === "working"}
                className="mt-4 min-h-13 w-full rounded-md bg-board text-lg font-semibold text-white disabled:bg-quiet"
              >
                {step !== "working" ? "Pay cash at the counter" : online ? "Placing your order…" : "Waiting for internet…"}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function lineText({ kind, rate, sides, ratePaise }: PriceLine, all: PriceLine[]): string {
  const name = kind === "bw" ? "black and white" : "colour";
  const alone = rate === "single" && all.some((line) => line.rate === "double");
  return `${sides} ${name} ${sides === 1 ? "side" : "sides"} × ${rupees(ratePaise)}${alone ? ", on one side only" : ""}`;
}
