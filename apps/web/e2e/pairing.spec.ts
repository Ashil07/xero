import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { db, SHOP } from "./local";

// Pairing a shop's PC with a one-time code, and removing it again. Uses the sample shop's logins from scripts/local.ts.
test.describe.configure({ mode: "serial" });

const PASSWORD = "sample-shop-only";
const LOGINS = { owner: "owner@sample.test", staff: "staff@sample.test" } as const;
const made: string[] = [];

async function signIn(page: Page, who: keyof typeof LOGINS) {
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill(LOGINS[who]);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname === "/shop");
}

/** Signs in the way the print program does: with the public key and the PC's own login. */
async function signInAsPc(login: { email: string; password: string }) {
  const pc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await pc.auth.signInWithPassword(login);
  return { pc, error };
}

async function deviceByName(name: string) {
  const { data, error } = await db.from("devices").select("id, user_id, pairing_code_hash, paired_at, revoked_at, last_seen_at").eq("name", name).single();
  if (error) throw new Error(error.message);
  return data;
}

test.afterAll(async () => {
  for (const name of made) {
    const { data } = await db.from("devices").select("user_id").eq("name", name);
    for (const row of data ?? []) if (row.user_id) await db.auth.admin.deleteUser(row.user_id);
    await db.from("devices").delete().eq("name", name);
  }
});

test("the owner pairs a PC with a one-time code, and the PC gets a login for this shop only", async ({ page, request }) => {
  const name = `Test PC ${Date.now()}`;
  made.push(name);
  await signIn(page, "owner");

  const answer = await page.request.post("/api/my-shop/devices", { data: { name } });
  expect(answer.status()).toBe(200);
  const { code, expiresAt } = await answer.json();
  expect(code).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(9 * 60_000);

  // Only a hash is saved, never the code.
  const waiting = await deviceByName(name);
  expect(waiting.pairing_code_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(waiting.pairing_code_hash).not.toContain(code.replace("-", ""));

  // The PC types the code, maybe in small letters. It is not signed in, so it uses a plain request.
  const paired = await request.post("/api/devices/pair", { data: { code: code.toLowerCase() } });
  expect(paired.status()).toBe(200);
  const login = await paired.json();
  expect(Object.keys(login).sort()).toEqual(["deviceName", "email", "password", "publishableKey", "shopName", "supabaseUrl"]);
  expect(login.publishableKey).toBe(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  expect(JSON.stringify(login)).not.toContain(process.env.SUPABASE_SECRET_KEY);
  expect(login.deviceName).toBe(name);
  expect(JSON.stringify(login)).not.toMatch(/secret|sb_secret|service_role/i);

  const after = await deviceByName(name);
  expect(after.paired_at).not.toBeNull();
  expect(after.user_id).not.toBeNull();
  expect(after.pairing_code_hash).toBeNull();

  // The same code never works twice.
  const again = await request.post("/api/devices/pair", { data: { code } });
  expect(again.status()).toBe(400);

  // The PC's login can send a sign of life and sees only its own shop.
  const { pc, error } = await signInAsPc(login);
  expect(error).toBeNull();
  expect((await pc.rpc("device_heartbeat")).error).toBeNull();
  expect((await deviceByName(name)).last_seen_at).not.toBeNull();
  const shops = await pc.from("shops").select("slug");
  expect(shops.data).toEqual([{ slug: SHOP }]);
});

test("a wrong or badly typed code is refused, with no login made", async ({ request }) => {
  const started = Date.now();
  for (const code of ["AAAA-AAAA", "nonsense", "", 12345678]) {
    const answer = await request.post("/api/devices/pair", { data: { code } });
    expect(answer.status()).toBe(400);
    expect((await answer.json()).error).toContain("Ask the owner for a new code");
  }
  // Other tests pair PCs at the same time, so count only PC logins that belong to no PC.
  // A wrong code that made a login would leave one of those behind.
  const { data } = await db.auth.admin.listUsers({ perPage: 1000 });
  const newPcLogins = data.users.filter((user) => user.email?.endsWith("@devices.invalid") && Date.parse(user.created_at) >= started - 1000);
  const { data: devices } = await db.from("devices").select("user_id").not("user_id", "is", null);
  const linked = new Set(devices!.map((device) => device.user_id));
  expect(newPcLogins.filter((user) => !linked.has(user.id))).toEqual([]);
});

test("a code older than 10 minutes is refused", async ({ page, request }) => {
  const name = `Old code PC ${Date.now()}`;
  made.push(name);
  await signIn(page, "owner");
  const { code } = await (await page.request.post("/api/my-shop/devices", { data: { name } })).json();
  await db.from("devices").update({ pairing_expires_at: new Date(Date.now() - 1000).toISOString() }).eq("name", name);

  const answer = await request.post("/api/devices/pair", { data: { code } });
  expect(answer.status()).toBe(400);
  // The PC was not paired. Another test making a code at the same time may already have tidied the old row away.
  const { data: rows } = await db.from("devices").select("paired_at, user_id").eq("name", name);
  expect(rows!.every((row) => row.paired_at === null && row.user_id === null)).toBe(true);
});

test("staff cannot make a code or remove a PC", async ({ page }) => {
  const name = `Staff try ${Date.now()}`;
  made.push(name);
  await signIn(page, "staff");
  const answer = await page.request.post("/api/my-shop/devices", { data: { name } });
  expect(answer.status()).toBe(403);
  expect((await db.from("devices").select("id").eq("name", name)).data).toEqual([]);

  const { data: sample } = await db.from("devices").select("id").eq("name", "Sample PC").single();
  const removal = await page.request.post(`/api/my-shop/devices/${sample!.id}/remove`, { data: {} });
  expect(removal.status()).toBe(403);
  expect((await db.from("devices").select("revoked_at").eq("id", sample!.id).single()).data!.revoked_at).toBeNull();
});

test("when the owner removes a PC, its login stops working at once", async ({ page, request }) => {
  const name = `Removed PC ${Date.now()}`;
  made.push(name);
  await signIn(page, "owner");
  const { code } = await (await page.request.post("/api/my-shop/devices", { data: { name } })).json();
  const login = await (await request.post("/api/devices/pair", { data: { code } })).json();
  const { pc } = await signInAsPc(login);
  expect((await pc.rpc("device_heartbeat")).error).toBeNull();

  const { id } = await deviceByName(name);
  const removal = await page.request.post(`/api/my-shop/devices/${id}/remove`, { data: {} });
  expect(removal.status()).toBe(200);
  expect((await deviceByName(name)).revoked_at).not.toBeNull();

  // The session it already had is refused by the database, and its login cannot sign in again.
  expect((await pc.rpc("device_heartbeat")).error).not.toBeNull();
  expect((await signInAsPc(login)).error).not.toBeNull();

  // Removing it twice says so.
  expect((await page.request.post(`/api/my-shop/devices/${id}/remove`, { data: {} })).status()).toBe(404);
});

test("signed out visitors cannot make a code", async ({ request }) => {
  const answer = await request.post("/api/my-shop/devices", { data: { name: "Nobody" } });
  expect(answer.status()).toBe(401);
});
