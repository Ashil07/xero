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
    setMessage({ good: true, text: `${found.code} collected. Its files are deleted.` });
    setFound(null);
    setTyped("");
    router.refresh();
  }

  return (
    <section aria-label="Pickup" className="flex flex-wrap items-center gap-x-8 gap-y-4">
      <form onSubmit={find} className="flex flex-wrap items-center gap-3">
        <label className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-xl font-bold">Pickup code</span>
          <input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            maxLength={30}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="K7P4"
            className="field w-28 py-2 sm:w-40 text-3xl font-bold tracking-wide uppercase placeholder:font-normal placeholder:text-edge"
          />
        </label>
        <button type="submit" disabled={busy} className="button self-stretch sm:px-6">
          Find
        </button>
      </form>
      {found && (
        <div role="region" aria-label={`Order ${found.number}`} className="flex grow flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-md bg-desk p-4">
          <div>
            <p className="flex flex-wrap items-baseline gap-x-4">
              <span className="text-3xl leading-tight font-bold tracking-wide">{found.code}</span>
              <span className="text-xl font-bold">
                {found.sheets === 1 ? "1 sheet" : `${found.sheets} sheets`}
                {found.copies > 1 ? ` (${found.copies} copies)` : ""}
              </span>
              <span>{found.total}</span>
            </p>
            <p>{found.advice}</p>
            <p className="text-sm text-quiet">Order {found.number}</p>
          </div>
          {found.canCollect && (
            <button type="button" disabled={busy} onClick={collect} className="button button-main min-h-14 px-8 text-lg">
              Collected
            </button>
          )}
        </div>
      )}
      {message && (
        <p role={message.good ? "status" : "alert"} className={`text-lg font-semibold ${message.good ? "text-good" : "text-bad"}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}
