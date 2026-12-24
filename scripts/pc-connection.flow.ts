// The print program's real database connection, against the local Supabase: pnpm test:flow
// Pairs its own test PC, so the sample PC that other tests use is never touched.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { connect } from "../apps/print-agent/src/connection.ts";
import type { SavedLogin } from "../apps/print-agent/src/pairing.ts";
import { localKeys, must, serverClient } from "./local.ts";
import { SAMPLE_SHOP } from "./seed.ts";

// The website is not needed here: these tests talk to the database only.
const SITE = "http://localhost:3000";
let server: SupabaseClient;
let login: SavedLogin;
let deviceId: string;

/** Pairs a PC the way /api/devices/pair does. */
async function pairTestPc(name: string): Promise<{ login: SavedLogin; deviceId: string; userId: string }> {
  const { url, publishableKey } = localKeys();
  const device = must(await server.from("devices").insert({ shop_id: SAMPLE_SHOP.id, name }).select("id").single());
  const email = `pc-${device.id}@devices.invalid`;
  const password = randomBytes(24).toString("base64url");
  const made = await server.auth.admin.createUser({ email, password, email_confirm: true });
  if (made.error) throw new Error(made.error.message);
  must(await server.from("devices").update({ user_id: made.data.user.id, paired_at: new Date().toISOString() }).eq("id", device.id).select("id"));
  return {
    login: { email, password, supabaseUrl: url, publishableKey, shopName: "Sample shop", deviceName: name },
    deviceId: device.id,
    userId: made.data.user.id,
  };
}

beforeAll(async () => {
  server = serverClient();
  ({ login, deviceId } = await pairTestPc(`Flow PC ${Date.now()}`));
});

afterAll(async () => {
  const { data } = await server.from("devices").select("user_id").eq("id", deviceId).single();
  if (data?.user_id) await server.auth.admin.deleteUser(data.user_id);
  await server.from("devices").delete().eq("id", deviceId);
});

const printerRows = async () =>
  must(
    await server
      .from("printers")
      .select("windows_name, enabled, windows_colour, windows_double_sided, problem, test_only")
      .eq("device_id", deviceId)
      .order("windows_name"),
  );

test("the PC signs in with the public key, sends a sign of life and reports its printers", async () => {
  expect(login.publishableKey).not.toBe(localKeys().secretKey);
  const connected = await connect(login, SITE);
  if (!connected.ok) throw new Error(`could not connect: ${connected.pulse}`);
  const pc = connected.connection;

  expect(await pc.heartbeat()).toBe("ok");
  const { last_seen_at } = must(await server.from("devices").select("last_seen_at").eq("id", deviceId).single());
  expect(Date.now() - Date.parse(last_seen_at)).toBeLessThan(10_000);

  expect(
    await pc.reportPrinters([
      { name: "HP Laser", colour: false, doubleSided: true, problem: null, testOnly: false },
      { name: "Microsoft Print to PDF", colour: true, doubleSided: false, problem: "not_paper", testOnly: false },
      { name: "Test Shop Printer", colour: true, doubleSided: false, problem: null, testOnly: true },
    ]),
  ).toBe("ok");
  expect(await printerRows()).toEqual([
    { windows_name: "HP Laser", enabled: false, windows_colour: false, windows_double_sided: true, problem: null, test_only: false },
    { windows_name: "Microsoft Print to PDF", enabled: false, windows_colour: true, windows_double_sided: false, problem: "not_paper", test_only: false },
    { windows_name: "Test Shop Printer", enabled: false, windows_colour: true, windows_double_sided: false, problem: null, test_only: true },
  ]);

  // The print queue sees its own printers, all switched off until the owner chooses.
  const mine = await pc.queue.myPrinters();
  expect(Array.isArray(mine) && mine.map((printer) => [printer.name, printer.enabled, printer.testOnly])).toEqual([
    ["HP Laser", false, false],
    ["Microsoft Print to PDF", false, false],
    ["Test Shop Printer", false, true],
  ]);
  await pc.close();
});

test("once the owner removes the PC, its sign of life says removed", async () => {
  const connected = await connect(login, SITE);
  if (!connected.ok) throw new Error(`could not connect: ${connected.pulse}`);
  must(await server.from("devices").update({ revoked_at: new Date().toISOString() }).eq("id", deviceId).select("id"));

  expect(await connected.connection.heartbeat()).toBe("removed");
  expect(await connected.connection.reportPrinters([])).toBe("removed");
  await connected.connection.close();
  // Starting again, the removed PC is told so at once.
  expect(await connect(login, SITE)).toEqual({ ok: false, pulse: "removed" });
});

test("a PC whose login was deleted is told it was removed", async () => {
  const other = await pairTestPc(`Deleted PC ${Date.now()}`);
  await server.auth.admin.deleteUser(other.userId);
  expect(await connect(other.login, SITE)).toEqual({ ok: false, pulse: "removed" });
  await server.from("devices").delete().eq("id", other.deviceId);
});

test("with no database to reach, the PC says no internet and keeps its login", async () => {
  expect(await connect({ ...login, supabaseUrl: "http://127.0.0.1:9" }, SITE)).toEqual({ ok: false, pulse: "no-internet" });
});
