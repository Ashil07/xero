"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { parseOrderSettings, type OrderSettings } from "@print-shop/shared";
import { openCheckout } from "@/lib/checkout";
import { DraftStore } from "@/lib/draft-store";
import { OpenedFiles } from "@/lib/opened-files";
import { joinPages, tooManyPages } from "@/lib/order-pages";
import { noPlacedOrders, placedOrders, rememberOrder, statusLink, subscribePlacedOrders } from "@/lib/placed-orders";
import { readDraft } from "@/lib/settings-draft";
import type { ShopNow } from "@/lib/shop-status";
import { UploadQueue } from "@/lib/upload-queue";
import { Preview } from "./preview";
import { Settings } from "./settings";
import { ShopStatusLines } from "./shop-status-lines";
import { Total } from "./total";
import { Upload } from "./upload";
import { useQuote } from "./use-quote";
import { useShopNow } from "./use-shop-now";

function createStores(shop: string) {
  const queue = new UploadQueue(shop);
  return { queue, openedFiles: new OpenedFiles(queue), drafts: new DraftStore(shop) };
}

export function OrderForm({ shop, initial }: { shop: string; initial: ShopNow }) {
  const { status, options, cashProblem, onlinePay } = useShopNow(shop, initial);
  const [{ queue, openedFiles, drafts }] = useState(() => createStores(shop));
  const { items, closedMessage, uploaded } = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getServerSnapshot);
  const opened = useSyncExternalStore(openedFiles.subscribe, openedFiles.getSnapshot, openedFiles.getServerSnapshot);
  const draft = useSyncExternalStore(drafts.subscribe, drafts.getSnapshot, drafts.getServerSnapshot);

  useEffect(() => {
    queue.restore();
    drafts.restore();
    return openedFiles.follow();
  }, [queue, drafts, openedFiles]);

  const pages = joinPages(items);
  const pageCount = pages?.sizes.length ?? 0;
  const tooMany = tooManyPages(pageCount);
  const result = pages && pageCount > 0 ? readDraft(draft, pageCount, options) : null;
  // While a setting is being typed, the last good preview stays. Without it the page would jump.
  const [lastGood, setLastGood] = useState<OrderSettings | null>(null);
  if (result?.ok && JSON.stringify(result.value) !== JSON.stringify(lastGood)) setLastGood(result.value);
  const shown = result?.ok ? result.value : lastGood && parseOrderSettings(lastGood, pageCount).ok ? lastGood : null;
  const settings = result?.ok && !tooMany ? result.value : null;
  const [paying, setPaying] = useState(false);
  const quote = useQuote(queue, uploaded, settings, options, async (method) => {
    const token = queue.finish();
    drafts.reset();
    if (!token) return;
    rememberOrder(shop, token);
    if (method === "online") {
      // Opened here, because the address of this page holds nothing private.
      setPaying(true);
      await openCheckout(token);
      setPaying(false); // The back button can bring this page back as it was.
    }
    // Paid, closed or not opened: the status page knows, and offers to pay again.
    window.location.assign(statusLink(token));
  });
  const placed = useSyncExternalStore(subscribePlacedOrders, () => placedOrders(shop), noPlacedOrders);
  const hasFiles = items.some((item) => item.state !== "failed");

  if (paying) return <Notice>Opening the payment window…</Notice>;
  return (
    <>
      <ShopStatusLines status={status} />
      {placed.length > 0 && (
        <nav aria-label="Your orders" className="border-b border-rule px-5 py-4">
          {placed.map(({ token, at }) => (
            <a key={token} href={statusLink(token)} className="flex min-h-12 items-center font-semibold text-board underline">
              Your order from {new Date(at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}
            </a>
          ))}
        </nav>
      )}
      <Upload queue={queue} items={items} closedMessage={closedMessage} ranges={pages?.ranges ?? null} />
      {!closedMessage && hasFiles && (
        <>
          {opened.failed ? (
            <Notice>
              The preview did not load. Check your internet, then try again.
              <button type="button" onClick={openedFiles.retry} className="mt-3 block min-h-12 rounded-md bg-board px-5 font-semibold text-white">
                Try again
              </button>
            </Notice>
          ) : tooMany ? (
            <Notice>{tooMany}</Notice>
          ) : result && shown ? (
            <Preview settings={shown} pages={pages!} opened={opened.files} outdated={!result.ok} />
          ) : (
            <Notice>{result ? "Fix the setting marked in red to see the preview." : "Opening your files…"}</Notice>
          )}
          {result && !tooMany && (
            <>
              <Settings draft={draft} result={result} options={options} onChange={(changes) => drafts.change(changes)} />
              <Total
                result={quote.result}
                waitingFor={!settings ? "Fix the setting marked in red to see the price." : !uploaded ? "The price comes when your files have uploaded." : null}
                pageCount={pageCount}
                onRetry={quote.askAgain}
                step={quote.step}
                cashProblem={cashProblem}
                onlinePay={onlinePay}
                codePrinted={draft.marginCode}
                onPay={quote.place}
              />
            </>
          )}
        </>
      )}
    </>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <section role="status" className="border-t border-rule bg-desk px-5 py-6 font-medium">
      {children}
    </section>
  );
}
