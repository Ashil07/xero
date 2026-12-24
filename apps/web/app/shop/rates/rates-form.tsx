"use client";

import { useState } from "react";
import type { RateKind, Sides } from "@print-shop/shared";
import { RATE_KINDS, SIDES, type RateForm } from "@/lib/shop-rates";
import { sendSave } from "../save";

type Message = { good: boolean; text: string } | null;

export function RatesForm({ initial }: { initial: RateForm }) {
  const [rates, setRates] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  const change = (kind: RateKind, sides: Sides, text: string) => {
    setRates((current) => ({ ...current, [kind]: { ...current[kind], [sides]: text } }));
    setMessage(null);
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    // The rupees are sent as typed. The server turns them into paise and checks them again.
    const result = await sendSave("/api/my-shop/rates", rates);
    setSaving(false);
    setMessage(result.ok ? { good: true, text: "Saved." } : { good: false, text: result.error });
  }

  return (
    <form onSubmit={save} className="mt-6">
      <table className="w-full border-collapse text-left">
        <thead>
          <tr>
            <th className="border-b border-rule py-2 pr-3">Printing</th>
            {SIDES.map(({ sides, label }) => (
              <th key={sides} className="border-b border-rule px-3 py-2">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {RATE_KINDS.map(({ kind, label, required }) => (
            <tr key={kind}>
              <th scope="row" className="border-b border-rule py-3 pr-3 font-normal">
                {label}
                {!required && <span className="block text-sm text-quiet">Optional</span>}
              </th>
              {SIDES.map(({ sides, label: sidesLabel }) => (
                <td key={sides} className="border-b border-rule px-3 py-3">
                  <span className="flex items-center gap-1">
                    ₹
                    <input
                      inputMode="decimal"
                      aria-label={`${label}, ${sidesLabel.toLowerCase()}, in rupees`}
                      value={rates[kind][sides]}
                      onChange={(event) => change(kind, sides, event.target.value)}
                      required={required}
                      pattern="\d{1,5}(\.\d{1,2})?"
                      title="Rupees, like 2 or 2.50"
                      className="w-24 rounded border border-rule p-2"
                    />
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-sm text-quiet">
        Black and white pages in mixed files: used only when Settings says to print the whole file on the colour printer. Leave it
        empty to charge the normal black and white rate.
      </p>
      <div className="mt-6 flex items-center gap-4">
        <button type="submit" disabled={saving} className="rounded bg-board px-5 py-3 font-semibold text-white disabled:opacity-60">
          {saving ? "Saving…" : "Save rates"}
        </button>
        {message && (
          <p role="status" className={message.good ? "text-good" : "text-bad"}>
            {message.text}
          </p>
        )}
      </div>
    </form>
  );
}
