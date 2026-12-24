import type { MixedFileMode, Result } from "@print-shop/shared";

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];

/** The same shape as shops.opening_hours: {"mon": ["09:00", "21:00"]}. A missing day is closed. */
export type OpeningHours = Partial<Record<Day, [string, string]>>;

export type ShopSettings = {
  name: string;
  openingHours: OpeningHours;
  onlineApproval: boolean;
  cashEnabled: boolean;
  cashPaused: boolean;
  mixedFileMode: MixedFileMode;
};

const fail = (error: string) => ({ ok: false, error }) as const;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Checks settings sent by the browser. Anything unexpected is refused, not corrected. */
export function parseShopSettings(input: unknown): Result<ShopSettings> {
  if (typeof input !== "object" || input === null) return fail("Settings are missing.");
  const s = input as Record<string, unknown>;

  const name = typeof s.name === "string" ? s.name.trim() : "";
  if (name.length < 1 || name.length > 100) return fail("Enter a shop name of up to 100 letters.");

  const hours = parseOpeningHours(s.openingHours);
  if (!hours.ok) return hours;

  for (const key of ["onlineApproval", "cashEnabled", "cashPaused"] as const) {
    if (typeof s[key] !== "boolean") return fail("Choose yes or no for each option.");
  }
  if (s.mixedFileMode !== "colour_printer" && s.mixedFileMode !== "split") return fail("Choose how to print mixed files.");

  return {
    ok: true,
    value: {
      name,
      openingHours: hours.value,
      onlineApproval: s.onlineApproval as boolean,
      cashEnabled: s.cashEnabled as boolean,
      cashPaused: s.cashPaused as boolean,
      mixedFileMode: s.mixedFileMode,
    },
  };
}

function parseOpeningHours(input: unknown): Result<OpeningHours> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return fail("Opening hours are missing.");
  const hours: OpeningHours = {};
  for (const [day, value] of Object.entries(input)) {
    if (!(DAYS as readonly string[]).includes(day)) return fail("Opening hours have an unknown day.");
    if (!Array.isArray(value) || value.length !== 2 || !value.every((time) => typeof time === "string" && CLOCK.test(time))) {
      return fail("Write each opening time like 09:00.");
    }
    if (value[0] === value[1]) return fail("A day cannot open and close at the same time. Untick it to close for the day.");
    hours[day as Day] = [value[0], value[1]];
  }
  return { ok: true, value: hours };
}

/** The columns in the shops table. */
export function toShopRow(settings: ShopSettings) {
  return {
    name: settings.name,
    opening_hours: settings.openingHours,
    online_approval: settings.onlineApproval,
    cash_enabled: settings.cashEnabled,
    cash_paused: settings.cashPaused,
    mixed_file_mode: settings.mixedFileMode,
  };
}

export const SHOP_COLUMNS = "name, opening_hours, online_approval, cash_enabled, cash_paused, mixed_file_mode";

/** Reads a shops row for the settings form. Broken opening hours show as closed, never as open. */
export function fromShopRow(row: Record<string, unknown>): ShopSettings {
  const hours = parseOpeningHours(row.opening_hours);
  const mode = row.mixed_file_mode === "split" ? "split" : "colour_printer";
  return {
    name: String(row.name ?? ""),
    openingHours: hours.ok ? hours.value : {},
    onlineApproval: row.online_approval === true,
    cashEnabled: row.cash_enabled === true,
    cashPaused: row.cash_paused === true,
    mixedFileMode: mode,
  };
}
