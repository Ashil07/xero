import { describe, expect, test } from "vitest";
import { fromShopRow, parseShopSettings, toShopRow } from "./shop-settings";

const good = {
  name: "  Sharma Xerox  ",
  openingHours: { mon: ["09:00", "21:00"], sat: ["18:00", "02:00"] },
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
  test("a shop can close after midnight", () => {
    expect(error(good)).toBeNull();
  });
  test("an empty or long name is refused", () => {
    expect(error({ ...good, name: "   " })).toMatch(/name/);
    expect(error({ ...good, name: "x".repeat(101) })).toMatch(/name/);
  });
  test("broken opening hours are refused", () => {
    expect(error({ ...good, openingHours: { funday: ["09:00", "21:00"] } })).toMatch(/unknown day/);
    expect(error({ ...good, openingHours: { mon: ["9am", "21:00"] } })).toMatch(/09:00/);
    expect(error({ ...good, openingHours: { mon: ["24:00", "21:00"] } })).toMatch(/09:00/);
    expect(error({ ...good, openingHours: { mon: ["09:00"] } })).toMatch(/09:00/);
    expect(error({ ...good, openingHours: { mon: ["09:00", "09:00"] } })).toMatch(/same time/);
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
  test("nothing extra reaches the database, such as the slug", () => {
    const result = parseShopSettings({ ...good, slug: "new-slug", id: "other-shop" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(Object.keys(toShopRow(result.value)).sort()).toEqual(
      ["cash_enabled", "cash_paused", "mixed_file_mode", "name", "online_approval", "opening_hours"],
    );
  });
});

describe("fromShopRow", () => {
  test("broken saved hours show as closed, and odd values as off", () => {
    expect(fromShopRow({ name: "Shop", opening_hours: { mon: "all day" }, cash_enabled: "yes", mixed_file_mode: "x" })).toEqual({
      name: "Shop",
      openingHours: {},
      onlineApproval: false,
      cashEnabled: false,
      cashPaused: false,
      mixedFileMode: "colour_printer",
    });
  });
});
