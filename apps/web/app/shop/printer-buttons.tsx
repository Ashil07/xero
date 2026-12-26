"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendSave } from "./save";

/** `state` is worked out on the server from the dashboard's own choices, what Windows reports and whether the PC is online. */
type Printer = { id: string; name: string; paused: boolean; busyUntil: string | null; state: { text: string; ready: boolean } };

/** Pause or resume a printer, or mark it busy for 10 minutes for photocopying. A job already printing carries on. */
export function PrinterButtons({ printer, now }: { printer: Printer; now: number }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // "now" is the server's time, sent again with every refresh of the page (every 10 seconds).
  const busy = printer.busyUntil !== null && Date.parse(printer.busyUntil) > now;

  async function change(body: { paused?: boolean; busy?: boolean }) {
    setSaving(true);
    setMessage(null);
    const result = await sendSave(`/api/my-shop/printers/${printer.id}/state`, body);
    setSaving(false);
    if (!result.ok) return setMessage(result.error);
    router.refresh();
  }

  return (
    <>
      <span role="status" className={printer.state.ready ? "text-good" : "text-warn"}>
        {printer.state.text}
      </span>
      <button type="button" disabled={saving} onClick={() => change({ paused: !printer.paused })} className="rounded border border-rule px-3 py-1 text-sm">
        {printer.paused ? "Resume" : "Pause"}
      </button>
      <button type="button" disabled={saving} onClick={() => change({ busy: !busy })} className="rounded border border-rule px-3 py-1 text-sm">
        {busy ? "Not busy any more" : "Busy for 10 minutes"}
      </button>
      {message && (
        <span role="alert" className="text-sm text-bad">
          {message}
        </span>
      )}
    </>
  );
}
