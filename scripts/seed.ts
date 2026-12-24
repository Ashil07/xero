// Creates the sample shop. Safe to run again: it puts the sample settings back and keeps the orders.
import { pathToFileURL } from "node:url";
import { must, SAMPLE_LOGINS, SAMPLE_PASSWORD, serverClient } from "./local.ts";

export const SAMPLE_SHOP = { id: "5a000000-0000-4000-8000-000000000001", slug: "sample-shop" };
export const SAMPLE_PRINTERS = {
  bw: "5a000000-0000-4000-8000-000000000011",
  colour: "5a000000-0000-4000-8000-000000000012",
};
const DEVICE_ID = "5a000000-0000-4000-8000-000000000002";
const WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export async function seed() {
  const db = serverClient();
  const save = async (table: string, rows: object | object[]) => must(await db.from(table).upsert(rows).select());

  const { users } = must(await db.auth.admin.listUsers({ perPage: 1000 }));
  const userId = async (email: string) =>
    users.find((user) => user.email === email)?.id ??
    must(await db.auth.admin.createUser({ email, password: SAMPLE_PASSWORD, email_confirm: true })).user!.id;

  await save("shops", {
    ...SAMPLE_SHOP,
    name: "Sample Shop",
    opening_hours: Object.fromEntries(WEEK.map((day) => [day, ["00:00", "23:59"]])),
    online_approval: false,
    cash_enabled: true,
    cash_paused: false,
    mixed_file_mode: "colour_printer",
  });
  await save("shop_members", [
    { shop_id: SAMPLE_SHOP.id, user_id: await userId(SAMPLE_LOGINS.owner), role: "owner" },
    { shop_id: SAMPLE_SHOP.id, user_id: await userId(SAMPLE_LOGINS.staff), role: "staff" },
  ]);
  await save("devices", {
    id: DEVICE_ID,
    shop_id: SAMPLE_SHOP.id,
    name: "Sample PC",
    user_id: await userId(SAMPLE_LOGINS.device),
    paired_at: new Date().toISOString(),
    revoked_at: null,
  });
  // windows_* is what the PC would report. Without it, the dashboard unticks colour and both sides.
  const printer = { shop_id: SAMPLE_SHOP.id, device_id: DEVICE_ID, can_double_sided: true, windows_double_sided: true, enabled: true, paused: false, busy_until: null };
  await save("printers", [
    { ...printer, id: SAMPLE_PRINTERS.bw, windows_name: "Fake black and white", can_bw: true, can_colour: false, windows_colour: false },
    { ...printer, id: SAMPLE_PRINTERS.colour, windows_name: "Fake colour", can_bw: true, can_colour: true, windows_colour: true },
  ]);
  await save("rates", [
    { shop_id: SAMPLE_SHOP.id, kind: "bw", sides: "single", price_paise: 200 },
    { shop_id: SAMPLE_SHOP.id, kind: "bw", sides: "double", price_paise: 150 },
    { shop_id: SAMPLE_SHOP.id, kind: "colour", sides: "single", price_paise: 1000 },
    { shop_id: SAMPLE_SHOP.id, kind: "colour", sides: "double", price_paise: 900 },
  ]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await seed();
  console.log(`Sample shop ready: /s/${SAMPLE_SHOP.slug}`);
  console.log("Its logins are at the top of scripts/local.ts.");
}
