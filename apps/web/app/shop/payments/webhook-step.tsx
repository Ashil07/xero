"use client";

import { useState } from "react";
import type { WebhookAddress } from "@/lib/webhook-address";
import { sendSave } from "../save";

/** Optional: without it, the customer's page and the 5-minute check still find every payment. */
export function WebhookStep({ address }: { address: WebhookAddress }) {
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function make() {
    if (!window.confirm("Make a new secret? If Razorpay already has one from this page, it stops working until you paste the new one there.")) return;
    setBusy(true);
    setProblem(null);
    const result = await sendSave("/api/my-shop/payment-keys/webhook", {});
    setBusy(false);
    if (!result.ok) return setProblem(result.error);
    setSecret((result.answer as { secret: string }).secret);
  }

  return (
    <section className="mt-10 border-t border-rule pt-6" aria-labelledby="webhook-heading">
      <h2 id="webhook-heading" className="text-lg font-bold">Hear about payments at once (optional)</h2>
      <p className="mt-1">
        Payments work without this. With it, Razorpay tells us the moment a customer pays, even if they close the page. Otherwise it can take up to 5 minutes.
      </p>
      {!address.reachable ? (
        <p className="mt-3 text-warn">Not possible yet: this website is not online, so Razorpay cannot reach it.</p>
      ) : (
        <ol className="mt-3 list-decimal space-y-3 pl-6">
          <li>
            In Razorpay, open <strong>Account &amp; Settings</strong>, then <strong>Webhooks</strong>, and add one.
          </li>
          <li>
            Paste this address:
            <Copy name="Webhook address" text={address.url} />
          </li>
          <li>
            Paste this secret:
            {secret ? (
              <>
                <Copy name="Webhook secret" text={secret} />
                <span className="text-quiet">It is shown only now. If you lose it, make a new one.</span>
              </>
            ) : (
              <span className="mt-1 block">
                <button type="button" onClick={make} disabled={busy} className="button">
                  {busy ? "Making…" : "Make a secret"}
                </button>
              </span>
            )}
            {problem && <span role="alert" className="mt-1 block text-bad">{problem}</span>}
          </li>
          <li>
            Tick only <strong>payment.captured</strong> and <strong>order.paid</strong>, then save.
          </li>
        </ol>
      )}
    </section>
  );
}

/** A read-only box to copy from. Pressing it selects everything, which also works where copying is blocked. */
function Copy({ name, text }: { name: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  return (
    <span className="mt-1 flex max-w-xl gap-2">
      <input readOnly aria-label={name} value={text} onFocus={(event) => event.target.select()} className="field min-w-0 grow" />
      <button type="button" onClick={copy} aria-label={`Copy the ${name.toLowerCase()}`} className="button">
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}
