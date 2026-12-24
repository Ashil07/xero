"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  canEverPrint,
  describePrinterUse,
  PRINTER_PROBLEM_MESSAGES,
  suggestPrinterUse,
  type PrinterProblem,
  type PrinterUse,
} from "@print-shop/shared";
import { allowedUse, untickedMessage } from "@/lib/printer-use";
import { isOnline } from "@/lib/shop-status";
import { sendSave } from "../save";

export type PcDevice = { id: string; name: string; paired: boolean; codeExpiresAt: string | null; lastSeenAt: string | null };
export type PcPrinter = {
  id: string;
  deviceId: string;
  name: string;
  enabled: boolean;
  use: PrinterUse;
  /** What Windows says it can do. */
  colour: boolean;
  doubleSided: boolean;
  problem: PrinterProblem | null;
  testOnly: boolean;
};
type Props = { serverNow: number; isOwner: boolean; pcs: PcDevice[]; printers: PcPrinter[] };
type Message = { good: boolean; text: string } | null;

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** The server's time, ticking every second, so "offline" shows the moment 3 minutes pass, whatever this computer's clock says. */
function useServerClock(serverNow: number): Date {
  const [clock, setClock] = useState(() => ({ offset: 0, now: new Date(serverNow) }));
  useEffect(() => {
    const offset = serverNow - Date.now();
    const tick = () => setClock({ offset, now: new Date(Date.now() + offset) });
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [serverNow]);
  return clock.now;
}

export function PcList({ serverNow, isOwner, pcs, printers }: Props) {
  const router = useRouter();
  const now = useServerClock(serverNow);

  // Fetch the latest sign of life and printer list every 30 seconds.
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 30_000);
    return () => clearInterval(timer);
  }, [router]);

  const paired = pcs.filter((pc) => pc.paired);
  const suggestion = suggestPrinterUse(printers.filter((printer) => paired.some((pc) => pc.id === printer.deviceId)));
  const alreadyUsed =
    suggestion?.printer.enabled &&
    suggestion.printer.use.bw === suggestion.use.bw &&
    suggestion.printer.use.colour === suggestion.use.colour &&
    suggestion.printer.use.doubleSided === suggestion.use.doubleSided;

  return (
    <div className="mt-6 space-y-8">
      {pcs.length === 0 && <p>No PC is paired yet. {isOwner ? "Pair the shop's PC below." : "Ask the owner to pair the shop's PC."}</p>}

      {suggestion && !alreadyUsed && (
        <Suggestion printer={suggestion.printer} use={suggestion.use} isOwner={isOwner} onSaved={() => router.refresh()} />
      )}

      {pcs.map((pc) => (
        <section key={pc.id} aria-label={pc.name} className="rounded border border-rule p-4">
          <PcStatus pc={pc} now={now} isOwner={isOwner} onRemoved={() => router.refresh()} />
          {pc.paired && (
            <PrinterList printers={printers.filter((printer) => printer.deviceId === pc.id)} isOwner={isOwner} onSaved={() => router.refresh()} />
          )}
        </section>
      ))}

      {isOwner && <PairPc onMade={() => router.refresh()} />}
    </div>
  );
}

function PcStatus({ pc, now, isOwner, onRemoved }: { pc: PcDevice; now: Date; isOwner: boolean; onRemoved: () => void }) {
  const [message, setMessage] = useState<Message>(null);
  const online = isOnline(pc.lastSeenAt, now);

  async function remove() {
    const question = pc.paired
      ? `Remove ${pc.name}? It will stop printing at once, and you will need a new code to pair it again.`
      : "Cancel this code? It will stop working.";
    if (!window.confirm(question)) return;
    const result = await sendSave(`/api/my-shop/devices/${pc.id}/remove`, {});
    if (result.ok) onRemoved();
    else setMessage({ good: false, text: result.error });
  }

  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 className="text-lg font-semibold">{pc.name}</h2>
        {pc.paired && (
          <span role="status" className={`font-semibold ${online ? "text-good" : "text-bad"}`}>
            {online ? "Online" : "Offline"}
          </span>
        )}
        {isOwner && (
          <button type="button" onClick={remove} className="ml-auto rounded border border-rule px-3 py-1">
            {pc.paired ? "Remove PC" : "Cancel code"}
          </button>
        )}
      </div>
      {!pc.paired && pc.codeExpiresAt && (
        <p className="mt-1 text-quiet">Waiting for the code to be typed into the print program. The code works until {time(pc.codeExpiresAt)}.</p>
      )}
      {pc.paired && pc.lastSeenAt === null && <p className="mt-1 text-quiet">No sign of life yet. Open the print program on this PC.</p>}
      {pc.paired && pc.lastSeenAt !== null && (
        <p className="mt-1 text-quiet">
          Last sign of life at {time(pc.lastSeenAt)}.
          {!online && " Check that the PC is switched on, connected to the internet, and the print program is open. Customers cannot pay online until it is back."}
        </p>
      )}
      {message && (
        <p role="alert" className="mt-2 text-bad">
          {message.text}
        </p>
      )}
    </div>
  );
}

function PrinterList({ printers, isOwner, onSaved }: { printers: PcPrinter[]; isOwner: boolean; onSaved: () => void }) {
  if (printers.length === 0) return <p className="mt-3 text-quiet">The print program has not listed this PC&apos;s printers yet.</p>;
  return (
    <ul className="mt-4 space-y-3">
      {printers.map((printer) => (
        <PrinterRow key={printer.id} printer={printer} isOwner={isOwner} onSaved={onSaved} />
      ))}
    </ul>
  );
}

function PrinterRow({ printer, isOwner, onSaved }: { printer: PcPrinter; isOwner: boolean; onSaved: () => void }) {
  // A feature that was saved but that Windows no longer reports is unticked here, and saving keeps it off.
  const allowed = allowedUse(printer.use, printer);
  const [choice, setChoice] = useState({ enabled: printer.enabled, ...allowed.use });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const notice = untickedMessage(allowed.unticked);
  const usable = canEverPrint(printer);
  const able = { bw: true, colour: printer.colour, doubleSided: printer.doubleSided };

  const change = (field: keyof typeof choice, value: boolean) => {
    setChoice((current) => ({ ...current, [field]: value }));
    setMessage(null);
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    const result = await sendSave(`/api/my-shop/printers/${printer.id}`, choice);
    setSaving(false);
    if (!result.ok) return setMessage({ good: false, text: result.error });
    const note = (result.answer as { message?: unknown } | null)?.message;
    // The page may have unticked a feature already, before sending. Say so either way.
    const explained = typeof note === "string" ? note : notice;
    setMessage({ good: true, text: explained ? `Saved. ${explained}` : "Saved." });
    onSaved();
  }

  return (
    <li aria-label={printer.name} className="border-t border-rule pt-3">
      <p className="font-semibold">
        {printer.name}
        {printer.testOnly && <span className="ml-2 rounded bg-desk px-2 py-0.5 text-sm text-warn">Test only</span>}
      </p>
      <p className={printer.problem ? "text-warn" : "text-good"}>{printer.problem ? PRINTER_PROBLEM_MESSAGES[printer.problem] : "Ready."}</p>
      {usable && <p className="text-sm text-quiet">Windows says it can print {describePrinterUse(able)}.</p>}
      {usable && !isOwner && <p className="text-sm">{printer.enabled ? `Used for ${describePrinterUse(printer.use)}.` : "Switched off."}</p>}

      {usable && isOwner && notice && (
        <p className="text-sm text-warn">{notice} Click Save to keep this.</p>
      )}
      {usable && isOwner && (
        <form onSubmit={save} className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={choice.enabled} onChange={(event) => change("enabled", event.target.checked)} />
            Switched on
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={choice.bw} onChange={(event) => change("bw", event.target.checked)} />
            Black and white
          </label>
          <label className={`flex items-center gap-2 ${printer.colour ? "" : "text-quiet"}`}>
            <input type="checkbox" checked={choice.colour} disabled={!printer.colour} onChange={(event) => change("colour", event.target.checked)} />
            Colour
          </label>
          <label className={`flex items-center gap-2 ${printer.doubleSided ? "" : "text-quiet"}`}>
            <input
              type="checkbox"
              checked={choice.doubleSided}
              disabled={!printer.doubleSided}
              onChange={(event) => change("doubleSided", event.target.checked)}
            />
            Both sides
          </label>
          <button type="submit" disabled={saving} className="rounded bg-board px-4 py-1 font-semibold text-white disabled:opacity-60">
            {saving ? "Saving…" : "Save"}
          </button>
          {message && (
            <span role="status" className={message.good ? "text-good" : "text-bad"}>
              {message.text}
            </span>
          )}
        </form>
      )}
    </li>
  );
}

function PairPc({ onMade }: { onMade: () => void }) {
  const [name, setName] = useState("");
  const [making, setMaking] = useState(false);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [message, setMessage] = useState<Message>(null);

  async function make(event: React.FormEvent) {
    event.preventDefault();
    setMaking(true);
    setMessage(null);
    const result = await sendSave("/api/my-shop/devices", { name });
    setMaking(false);
    if (!result.ok) return setMessage({ good: false, text: result.error });
    setCode(result.answer as { code: string; expiresAt: string });
    setName("");
    onMade();
  }

  return (
    <section aria-label="Pair a PC" className="rounded border border-rule p-4">
      <h2 className="text-lg font-semibold">Pair a PC</h2>
      {code && (
        <div role="status" className="mt-3 rounded bg-desk p-4">
          <p>Type this code into the print program on the shop&apos;s PC:</p>
          <p className="mt-2 font-mono text-3xl font-semibold tracking-widest" aria-label="Pairing code">
            {code.code}
          </p>
          <p className="mt-2 text-sm text-quiet">
            It works once, until {time(code.expiresAt)}. It is shown only now, so do not close this page until the PC is paired.
          </p>
        </div>
      )}
      <form onSubmit={make} className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col">
          Name for the PC
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={100}
            placeholder="Shop PC"
            className="mt-1 rounded border border-rule p-2"
          />
        </label>
        <button type="submit" disabled={making} className="rounded bg-board px-5 py-2 font-semibold text-white disabled:opacity-60">
          {making ? "Making a code…" : code ? "Make another code" : "Make a pairing code"}
        </button>
      </form>
      {message && (
        <p role="alert" className="mt-2 text-bad">
          {message.text}
        </p>
      )}
    </section>
  );
}

function Suggestion({ printer, use, isOwner, onSaved }: { printer: PcPrinter; use: PrinterUse; isOwner: boolean; onSaved: () => void }) {
  const [message, setMessage] = useState<Message>(null);

  async function accept() {
    const result = await sendSave(`/api/my-shop/printers/${printer.id}`, { enabled: true, ...use });
    if (result.ok) onSaved();
    else setMessage({ good: false, text: result.error });
  }

  return (
    <div role="region" aria-label="Suggestion" className="rounded border border-board bg-desk p-4">
      <p>
        <strong>{printer.name}</strong> is the only printer that can print orders. Suggested: use it for {describePrinterUse(use)}.
      </p>
      {isOwner ? (
        <button type="button" onClick={accept} className="mt-3 rounded bg-board px-4 py-2 font-semibold text-white">
          Use this suggestion
        </button>
      ) : (
        <p className="mt-2 text-quiet">Ask the owner to switch it on.</p>
      )}
      {message && (
        <p role="alert" className="mt-2 text-bad">
          {message.text}
        </p>
      )}
    </div>
  );
}
