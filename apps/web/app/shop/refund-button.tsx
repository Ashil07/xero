"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendSave } from "./save";

/** "Money given back": the shop returned the money by hand. The database checks who may press it. */
export function RefundButton({ paymentId, amount }: { paymentId: string; amount: string }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function press() {
    if (!window.confirm(`Have you given ${amount} back to the customer?`)) return;
    setSaving(true);
    setMessage(null);
    const result = await sendSave(`/api/my-shop/payments/${paymentId}/returned`, {});
    setSaving(false);
    if (!result.ok) return setMessage(result.error);
    router.refresh();
  }

  return (
    <div className="mt-2">
      <button type="button" disabled={saving} onClick={press} className="rounded bg-board px-3 py-1 text-sm font-semibold text-white disabled:opacity-60">
        Money given back
      </button>
      {message && (
        <p role="alert" className="mt-1 text-sm text-bad">
          {message}
        </p>
      )}
    </div>
  );
}
