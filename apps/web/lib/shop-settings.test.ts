import { describe, expect, test } from "vitest";
import { fromShopRow, parseShopSettings, toShopRow } from "./shop-settings";

const good = {
  name: "  Sharma Xerox  ",
  openingHours: { mon: ["09:00", "21:00"], sat: ["18:00", "02:00"] },
  overnightDays: ["sat"],
  onlineApproval: false,
  cashEnabled: true,
  cashPaused: false,
  mixedFileMode: "colour_printer",
};
const error = (input: unknown) => {
  const result = parseShopSettings(input);
  return result.ok ? null : result.error;
};

describe("parseShopSettings", () => {
  test("accepts good settings and trims the name", () => {
    const result = parseShopSettings(good);
    expect(result.ok && result.value.name).toBe("Sharma Xerox");
    expect(result.ok && result.value.openingHours).toEqual(good.openingHours);
  });
  test("an empty or long name is refused", () => {
    expect(error({ ...good, name: "   " })).toMatch(/name/);
    expect(error({ ...good, name: "x".repeat(101) })).toMatch(/name/);
  });
  test("broken opening hours are refused, naming the day", () => {
    expect(error({ ...good, openingHours: { funday: ["09:00", "21:00"] } })).toMatch(/unknown day/);
    expect(error({ ...good, openingHours: { mon: ["9am", "21:00"] } })).toBe("Monday: write each time like 09:00.");
    expect(error({ ...good, openingHours: { tue: ["24:00", "21:00"] } })).toBe("Tuesday: write each time like 09:00.");
    expect(error({ ...good, openingHours: { mon: ["09:00"] } })).toMatch(/^Monday: /);
    expect(error({ ...good, openingHours: { wed: ["09:00", "09:00"] } })).toMatch(/^Wednesday: opening and closing times are the same/);
    expect(error({ ...good, openingHours: [] })).toMatch(/missing/);
  });
  test("yes or no options must really be true or false", () => {
    expect(error({ ...good, cashPaused: "true" })).toMatch(/yes or no/);
    expect(error({ ...good, onlineApproval: undefined })).toMatch(/yes or no/);
  });
  test("only the two mixed-file modes are allowed", () => {
    expect(error({ ...good, mixedFileMode: "split" })).toBeNull();
    expect(error({ ...good, mixedFileMode: "cheapest" })).toMatch(/mixed/);
  });
  test("nothing extra reaches the database, such as the slug or the overnight ticks", () => {
    const result = parseShopSettings({ ...good, slug: "new-slug", id: "other-shop" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(Object.keys(toShopRow(result.value)).sort()).toEqual(
      ["cash_enabled", "cash_paused", "mixed_file_mode", "name", "online_approval", "opening_hours"],
    );
  });
});

describe("closing time after opening time", () => {
  test("closing before opening is refused, naming the day", () => {
    expect(error({ ...good, openingHours: { mon: ["18:00", "09:00"] }, overnightDays: [] })).toBe(
      'Monday: the closing time must be after the opening time. If the shop stays open past midnight, tick "Closes after midnight".',
    );
  });
  test("it is refused even if the tick is on another day", () => {
    expect(error({ ...good, openingHours: { mon: ["09:00", "21:00"], fri: ["18:00", "02:00"] }, overnightDays: ["mon"] })).toMatch(
      /^Monday: "Closes after midnight" is ticked, but it closes at 21:00/,
    );
    expect(error({ ...good, openingHours: { fri: ["18:00", "02:00"] }, overnightDays: ["sat"] })).toMatch(/^Friday: the closing time/);
  });
  test("a shop can stay open past midnight when the owner ticks it", () => {
    expect(error({ ...good, openingHours: { mon: ["18:00", "09:00"] }, overnightDays: ["mon"] })).toBeNull();
    expect(error({ ...good, openingHours: { sun: ["09:00", "00:00"] }, overnightDays: ["sun"] })).toBeNull();
  });
  test("a tick on a same-day shop is refused, so the tick always means what it says", () => {
    expect(error({ ...good, openingHours: { thu: ["09:00", "21:00"] }, overnightDays: ["thu"] })).toBe(
      'Thursday: "Closes after midnight" is ticked, but it closes at 21:00, the same day. Untick it or change the closing time.',
    );
  });
  test("11:59 pm counts as the same day, as the customer page reads it", () => {
    expect(error({ ...good, openingHours: { mon: ["00:00", "23:59"] }, overnightDays: [] })).toBeNull();
  });
  test("ticks on closed days are dropped", () => {
    const result = parseShopSettings({ ...good, overnightDays: ["sat", "tue"] });
    expect(result.ok && result.value.overnightDays).toEqual(["sat"]);
  });
  test("missing or unknown ticks are refused", () => {
    expect(error({ ...good, overnightDays: undefined })).toMatch(/Closes after midnight/);
    expect(error({ ...good, overnightDays: ["funday"] })).toMatch(/Closes after midnight/);
  });
});

describe("fromShopRow", () => {
  test("saved hours that run past midnight show with the box ticked", () => {
    const settings = fromShopRow({ name: "Shop", opening_hours: { mon: ["09:00", "21:00"], sat: ["18:00", "02:00"] } });
    expect(settings.overnightDays).toEqual(["sat"]);
    expect(parseShopSettings(settings).ok).toBe(true);
  });
  test("broken saved hours show as closed, and odd values as off", () => {
    expect(fromShopRow({ name: "Shop", opening_hours: { mon: "all day" }, cash_enabled: "yes", mixed_file_mode: "x" })).toEqual({
      name: "Shop",
      openingHours: {},
      overnightDays: [],
      onlineApproval: false,
      cashEnabled: false,
      cashPaused: false,
      mixedFileMode: "colour_printer",
    });
  });
});
