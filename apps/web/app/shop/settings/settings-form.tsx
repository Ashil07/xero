"use client";

import { useRef, useState } from "react";
import { DAY_NAMES, DAYS, parseShopSettings, type Day, type ShopSettings } from "@/lib/shop-settings";
import { sendSave } from "../save";

type Message = { good: boolean; text: string } | null;

export function SettingsForm({ initial }: { initial: ShopSettings }) {
  const [settings, setSettings] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  // Counts changes, so "Saved." is not shown for a save that started before the latest change.
  const changes = useRef(0);

  // Every change goes through here, and clears "Saved." or an old error at once.
  const change = (update: Partial<ShopSettings>) => {
    changes.current += 1;
    setSettings((current) => ({ ...current, ...update }));
    setMessage(null);
  };
  const setDay = (day: Day, hours: [string, string] | undefined) => {
    const openingHours = { ...settings.openingHours };
    if (hours) openingHours[day] = hours;
    else delete openingHours[day];
    const overnightDays = hours ? settings.overnightDays : settings.overnightDays.filter((d) => d !== day);
    change({ openingHours, overnightDays });
  };
  const setOvernight = (day: Day, ticked: boolean) => {
    const others = settings.overnightDays.filter((d) => d !== day);
    change({ overnightDays: ticked ? [...others, day] : others });
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    // The same check the server makes, so mistakes show at once. The server checks again.
    const checked = parseShopSettings(settings);
    if (!checked.ok) {
      setMessage({ good: false, text: checked.error });
      return;
    }
    const sentAt = changes.current;
    setSaving(true);
    const result = await sendSave("/api/my-shop/settings", settings);
    setSaving(false);
    if (!result.ok) setMessage({ good: false, text: result.error });
    else if (changes.current === sentAt) setMessage({ good: true, text: "Saved." });
  }

  return (
    <form onSubmit={save} className="mt-6 space-y-10">
      <label className="block">
        <span className="text-lg font-bold">Shop name</span>
        <input
          value={settings.name}
          onChange={(event) => change({ name: event.target.value })}
          maxLength={100}
          required
          className="field mt-1 w-full"
        />
      </label>

      <fieldset>
        <legend className="text-lg font-bold">Opening hours</legend>
        <p className="text-quiet">
          Untick a day to close for the day. For open until midnight, choose 11:59 PM. If the shop stays open past midnight, tick
          &quot;Closes after midnight&quot;.
</p>
        <div className="mt-3 divide-y divide-rule border-y border-rule">
          {DAYS.map((day) => {
            const hours = settings.openingHours[day];
            return (
              <div key={day} className="grid items-center gap-x-4 gap-y-1 py-2 sm:grid-cols-[9rem_auto_1fr]">
                <label className="flex min-h-11 items-center gap-3 font-semibold">
                  <input type="checkbox" checked={Boolean(hours)} onChange={(event) => setDay(day, event.target.checked ? ["09:00", "21:00"] : undefined)} />
                  {DAY_NAMES[day]}
                </label>
                {hours ? (
                  <>
                    <span className="flex items-center gap-2">
                      <input
                        type="time"
                        aria-label={`${DAY_NAMES[day]} opens`}
                        value={hours[0]}
                        onChange={(event) => setDay(day, [event.target.value, hours[1]])}
                        required
                        className="field"
                      />
                      <span>to</span>
                      <input
                        type="time"
                        aria-label={`${DAY_NAMES[day]} closes`}
                        value={hours[1]}
                        onChange={(event) => setDay(day, [hours[0], event.target.value])}
                        required
                        className="field"
                      />
                    </span>
                    <span>
                      <label className="flex min-h-11 items-center gap-3">
                        <input
                          type="checkbox"
                          aria-label={`${DAY_NAMES[day]} closes after midnight`}
                          checked={settings.overnightDays.includes(day)}
                          onChange={(event) => setOvernight(day, event.target.checked)}
                        />
                        Closes after midnight
                      </label>
                      {settings.overnightDays.includes(day) && <span className="text-quiet">(closes {hours[1]} the next day)</span>}
                    </span>
                  </>
                ) : (
                  <span className="text-quiet">Closed</span>
                )}
              </div>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-lg font-bold">Payments</legend>
        <Toggle checked={settings.cashEnabled} onChange={(cashEnabled) => change({ cashEnabled })}>
          Accept cash and the shop&apos;s own UPI QR
        </Toggle>
        <Toggle checked={settings.cashPaused} onChange={(cashPaused) => change({ cashPaused })}>
          Pause cash orders for now
        </Toggle>
        <Toggle checked={settings.onlineApproval} onChange={(onlineApproval) => change({ onlineApproval })}>
          Check online orders myself before they print
        </Toggle>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-lg font-bold">Files with colour and black and white pages</legend>
        <label className="flex gap-3">
          <input
            type="radio"
            name="mixedFileMode"
            checked={settings.mixedFileMode === "colour_printer"}
            onChange={() => change({ mixedFileMode: "colour_printer" })}
          />
          <span>Print the whole file on the colour printer, in order (default)</span>
        </label>
        <label className="flex gap-3">
          <input type="radio" name="mixedFileMode" checked={settings.mixedFileMode === "split"} onChange={() => change({ mixedFileMode: "split" })} />
          <span>Split: colour sheets on the colour printer, the rest on black and white. You will need to merge two piles.</span>
        </label>
      </fieldset>

      <div className="flex items-center gap-4">
        <button type="submit" disabled={saving} className="button button-main px-6">
          {saving ? "Saving…" : "Save settings"}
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

function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (value: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex gap-3">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  );
}
