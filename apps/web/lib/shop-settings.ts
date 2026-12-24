import type { MixedFileMode, Result } from "@print-shop/shared";

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];
export const DAY_NAMES: Record<Day, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/**
 * The same shape as shops.opening_hours: {"mon": ["09:00", "21:00"]}. A missing day is closed.
 * A closing time before the opening time means the next day: ["18:00", "02:00"] is 6 pm to 2 am.
 * The customer page (lib/opening-hours.ts) reads it that way.
 */
export type OpeningHours = Partial<Record<Day, [string, string]>>;

export type ShopSettings = {
  name: string;
  openingHours: OpeningHours;
  /**
   * Days the owner has ticked "Closes after midnight". Only the form and the save check use it,
   * so a closing time before the opening time is never saved by mistake. It is not stored.
   */
  overnightDays: Day[];
  onlineApproval: boolean;
  cashEnabled: boolean;
  cashPaused: boolean;
  mixedFileMode: MixedFileMode;
};

const fail = (error: string) => ({ ok: false, error }) as const;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Checks settings before saving, in the browser and again on the server.
 * Anything unexpected is refused, not corrected.
 */
export function parseShopSettings(input: unknown): Result<ShopSettings> {
  if (typeof input !== "object" || input === null) return fail("Settings are missing.");
  const s = input as Record<string, unknown>;

  const name = typeof s.name === "string" ? s.name.trim() : "";
  if (name.length < 1 || name.length > 100) return fail("Enter a shop name of up to 100 letters.");

  const hours = readOpeningHours(s.openingHours);
  if (!hours.ok) return hours;
  const overnightDays = readOvernightDays(s.overnightDays, hours.value);
  if (!overnightDays.ok) return overnightDays;

  for (const key of ["onlineApproval", "cashEnabled", "cashPaused"] as const) {
    if (typeof s[key] !== "boolean") return fail("Choose yes or no for each option.");
  }
  if (s.mixedFileMode !== "colour_printer" && s.mixedFileMode !== "split") return fail("Choose how to print mixed files.");

  return {
    ok: true,
    value: {
      name,
      openingHours: hours.value,
      overnightDays: overnightDays.value,
      onlineApproval: s.onlineApproval as boolean,
      cashEnabled: s.cashEnabled as boolean,
      cashPaused: s.cashPaused as boolean,
      mixedFileMode: s.mixedFileMode,
    },
  };
}

/** Checks the shape and times of opening hours. */
function readOpeningHours(input: unknown): Result<OpeningHours> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return fail("Opening hours are missing.");
  const hours: OpeningHours = {};
  for (const [day, value] of Object.entries(input)) {
    if (!isDay(day)) return fail("Opening hours have an unknown day.");
    if (!Array.isArray(value) || value.length !== 2 || !value.every((time) => typeof time === "string" && CLOCK.test(time))) {
      return fail(`${DAY_NAMES[day]}: write each time like 09:00.`);
    }
    if (value[0] === value[1]) {
      return fail(`${DAY_NAMES[day]}: opening and closing times are the same. Untick the day to close for the day.`);
    }
    hours[day] = [value[0], value[1]];
  }
  return { ok: true, value: hours };
}

/** A closing time before the opening time is allowed only on days ticked "Closes after midnight", and the other way round. */
function readOvernightDays(input: unknown, hours: OpeningHours): Result<Day[]> {
  if (!Array.isArray(input) || !input.every(isDay)) return fail('Choose "Closes after midnight" for each day again.');
  for (const day of DAYS) {
    const times = hours[day];
    if (!times) continue;
    const ticked = input.includes(day);
    const closesNextDay = closesAfterMidnight(times);
    if (closesNextDay && !ticked) {
      return fail(
        `${DAY_NAMES[day]}: the closing time must be after the opening time. If the shop stays open past midnight, tick "Closes after midnight".`,
      );
    }
    if (!closesNextDay && ticked) {
      return fail(`${DAY_NAMES[day]}: "Closes after midnight" is ticked, but it closes at ${times[1]}, the same day. Untick it or change the closing time.`);
    }
  }
  // Ticks on closed days mean nothing, so they are dropped.
  return { ok: true, value: DAYS.filter((day) => hours[day] && input.includes(day)) };
}

/** Times are "HH:MM", so comparing the text compares the times. */
export function closesAfterMidnight([opens, closes]: [string, string]): boolean {
  return closes < opens;
}

function isDay(value: unknown): value is Day {
  return (DAYS as readonly unknown[]).includes(value);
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
  const read = readOpeningHours(row.opening_hours);
  const hours = read.ok ? read.value : {};
  const mode = row.mixed_file_mode === "split" ? "split" : "colour_printer";
  return {
    name: String(row.name ?? ""),
    openingHours: hours,
    // Hours saved as running past midnight show with the box already ticked.
    overnightDays: DAYS.filter((day) => hours[day] && closesAfterMidnight(hours[day])),
    onlineApproval: row.online_approval === true,
    cashEnabled: row.cash_enabled === true,
    cashPaused: row.cash_paused === true,
    mixedFileMode: mode,
  };
}
