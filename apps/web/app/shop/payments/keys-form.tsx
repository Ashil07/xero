"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { parsePaymentKeys } from "@/lib/payment-keys";
import { sendSave } from "../save";

/** Saved keys are never shown again, so the boxes always start empty. */
export function KeysForm({ saved }: { saved: boolean }) {
  const router = useRouter();
  const [keyId, setKeyId] = useState("");
  const [keySecret, setKeySecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ good: boolean; text: string } | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    // The same check the server makes, so mistakes show at once. The server checks again, and asks Razorpay.
    const checked = parsePaymentKeys({ keyId, keySecret });
    if (!checked.ok) return setMessage({ good: false, text: checked.error });
    setSaving(true);
    setMessage(null);
    const result = await sendSave("/api/my-shop/payment-keys", checked.value);
    setSaving(false);
    if (!result.ok) return setMessage({ good: false, text: result.error });
    setKeyId("");
    setKeySecret("");
    setMessage({ good: true, text: "Razorpay accepted the keys. Saved." });
    router.refresh();
  }

  return (
    <section className="mt-8" aria-labelledby="keys-heading">
      <h2 id="keys-heading" className="text-lg font-bold">{saved ? "Change the Razorpay keys" : "Add your Razorpay keys"}</h2>
      {saved && <p className="text-quiet">Only needed if you made new keys in Razorpay. Use the same Razorpay account, because earlier refunds come from there.</p>}
      <ol className="mt-3 list-decimal space-y-1 pl-6">
        <li>
          Sign in to{" "}
          <a href="https://dashboard.razorpay.com" target="_blank" rel="noreferrer" className="font-semibold text-board underline">
            dashboard.razorpay.com
          </a>{" "}
          and switch on <strong>Test Mode</strong>.
        </li>
        <li>
          Open <strong>Account &amp; Settings</strong>, then <strong>API keys</strong>, and make a key.
        </li>
        <li>
          If it asks for server IP addresses, choose <strong>Generate without IP whitelist</strong>.
        </li>
        <li>Copy both keys here. Razorpay shows the Key Secret only once.</li>
      </ol>
      <form onSubmit={save} noValidate className="mt-4 max-w-md space-y-4">
        <label className="block font-semibold">
          Key Id
          <input
            value={keyId}
            onChange={(event) => setKeyId(event.target.value)}
            placeholder="rzp_test_…"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="field mt-1 w-full font-normal"
          />
        </label>
        <label className="block font-semibold">
          Key Secret
          <input
            type="password"
            value={keySecret}
            onChange={(event) => setKeySecret(event.target.value)}
            autoComplete="off"
            className="field mt-1 w-full font-normal"
          />
        </label>
        <button type="submit" disabled={saving} className="button button-main px-6">
          {saving ? "Asking Razorpay…" : "Check and save"}
        </button>
        {message && (
          <p role="status" className={message.good ? "text-good" : "text-bad"}>
            {message.text}
          </p>
        )}
      </form>
    </section>
  );
}
