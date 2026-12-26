"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendSave } from "./save";

type Found = { id: string; number: number; code: string; stage: string; sheets: number; copies: number; total: string; advice: string; canCollect: boolean };

/** Staff type the code the customer shows, check the papers, and hand them over. */
export function PickupBox() {
  const router = useRouter();
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [message, setMessage] = useState<{ good: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function find(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFound(null);
    setMessage(null);
    try {
      const response = await fetch(`/api/my-shop/pickup?code=${encodeURIComponent(typed)}`);
      const answer = (await response.json().catch(() => null)) as (Found & { error?: string }) | null;
      if (response.ok && answer) setFound(answer);
      else setMessage({ good: false, text: answer?.error ?? "Could not look for the order. Try again." });
    } catch {
      setMessage({ good: false, text: "Could not look for the order. Check the internet connection and try again." });
    }
    setBusy(false);
  }

  async function collect() {
    if (!found) return;
    setBusy(true);
    const result = await sendSave(`/api/my-shop/orders/${found.id}`, { action: "collect", code: found.code });
    setBusy(false);
    if (!result.ok) return setMessage({ good: false, text: result.error });
    setMessage({ good: true, text: `Order #${found.number} collected. Its files are deleted.` });
    setFound(null);
    setTyped("");
    router.refresh();
  }

  return (
    <section aria-label="Pickup" className="mt-6 rounded border border-rule p-4">
      <h2 className="text-lg font-semibold">Pickup</h2>
      <form onSubmit={find} className="mt-2 flex flex-wrap items-end gap-3">
        <label className="flex flex-col">
          Pickup code
          <input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            maxLength={30}
            autoComplete="off"
            placeholder="K7P4"
            className="mt-1 w-28 rounded border border-rule p-2 font-mono uppercase"
          />
        </label>
        <button type="submit" disabled={busy} className="rounded border border-rule px-4 py-2 disabled:opacity-60">
          Find
        </button>
      </form>
      {found && (
        <div role="region" aria-label={`Order ${found.number}`} className="mt-3 rounded bg-desk p-3">
          <p>
            <span className="font-semibold">#{found.number}</span> <span className="font-mono">{found.code}</span> · {found.sheets} sheets
            {found.copies > 1 ? ` (${found.copies} copies)` : ""} · {found.total}
          </p>
          <p className="text-sm">{found.advice}</p>
          {found.canCollect && (
            <button type="button" disabled={busy} onClick={collect} className="mt-2 rounded bg-board px-4 py-2 font-semibold text-white disabled:opacity-60">
              Collected
            </button>
          )}
        </div>
      )}
      {message && (
        <p role={message.good ? "status" : "alert"} className={`mt-2 ${message.good ? "text-good" : "text-bad"}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}
