import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { db } from "./local";

// The "PC and printers" page. Each test pairs its own PC, so the sample PC that other tests use is never touched.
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

/** Makes a code on the page, then pairs a PC with it, the way the print program does. */
async function pairOnPage(page: Page, name: string): Promise<SupabaseClient> {
  made.push(name);
  await page.goto("/shop/pc");
  await page.getByLabel("Name for the PC").fill(name);
  await page.getByRole("button", { name: "Make a pairing code" }).click();
  const code = await page.getByLabel("Pairing code").textContent();
  await expect(page.getByRole("region", { name })).toContainText("Waiting for the code");

  const login = await (await page.request.post("/api/devices/pair", { data: { code } })).json();
  const pc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await pc.auth.signInWithPassword(login);
  if (error) throw new Error(error.message);
  return pc;
}

const printer = (name: string, colour: boolean, doubleSided: boolean, problem: string | null = null, testOnly = false) => ({
  name,
  colour,
  double_sided: doubleSided,
  problem,
  test_only: testOnly,
});

test.afterAll(async () => {
  for (const name of made) {
    const { data } = await db.from("devices").select("user_id").eq("name", name);
    for (const row of data ?? []) if (row.user_id) await db.auth.admin.deleteUser(row.user_id);
    await db.from("devices").delete().eq("name", name);
  }
});

test("the page shows a PC as offline 3 minutes after its last sign of life, without reloading", async ({ page }) => {
  const name = `Clock PC ${Date.now()}`;
  await signIn(page, "owner");
  await pairOnPage(page, name);

  const section = page.getByRole("region", { name });
  await page.reload();
  await expect(section).toContainText("Not heard from this PC yet");

  // Pretend the last sign of life was 2 minutes 55 seconds ago.
  await db.from("devices").update({ last_seen_at: new Date(Date.now() - 175_000).toISOString() }).eq("name", name);
  await page.reload();
  await expect(section.getByRole("status")).toHaveText("Online");
  await expect(section.getByRole("status")).toHaveText("Offline", { timeout: 15_000 });
  await expect(section).toContainText("Customers cannot pay online until it is back");
});

test("each printer shows what Windows says, and why one cannot be used", async ({ page }) => {
  const name = `Printers PC ${Date.now()}`;
  await signIn(page, "owner");
  const pc = await pairOnPage(page, name);
  const reported = await pc.rpc("report_printers", {
    p_printers: [
      printer("HP LaserJet", false, true),
      printer("Microsoft Print to PDF", true, false, "not_paper"),
      printer("Fax", false, false, "fax"),
      printer("Test Shop Printer", true, false, null, true),
    ],
  });
  expect(reported.error).toBeNull();
  await page.reload();

  const section = page.getByRole("region", { name });
  const hp = section.getByRole("listitem", { name: "HP LaserJet" });
  await expect(hp).toContainText("Ready.");
  await expect(hp).toContainText("Windows says it can print black and white and both sides.");
  await expect(hp.getByLabel("Switched on")).not.toBeChecked();
  await expect(hp.getByLabel("Colour")).toBeDisabled();

  await expect(section.getByRole("listitem", { name: "Microsoft Print to PDF" })).toContainText("it does not print on paper");
  await expect(section.getByRole("listitem", { name: "Microsoft Print to PDF" }).getByLabel("Switched on")).toHaveCount(0);
  await expect(section.getByRole("listitem", { name: "Fax" })).toContainText("this is a fax");
  await expect(section.getByRole("listitem", { name: "Test Shop Printer" })).toContainText("Test only");

  // The owner switches the printer on.
  await hp.getByLabel("Switched on").check();
  await hp.getByRole("button", { name: "Save" }).click();
  await expect(hp.getByRole("status")).toHaveText("Saved.");
  const { data } = await db.from("printers").select("enabled, can_bw, can_colour, can_double_sided").eq("windows_name", "HP LaserJet").single();
  expect(data).toEqual({ enabled: true, can_bw: true, can_colour: false, can_double_sided: false });

  // Switch it off again at once, so no order made by another test is sent to this pretend printer.
  await hp.getByLabel("Switched on").uncheck();
  await hp.getByRole("button", { name: "Save" }).click();
  await expect(hp.getByRole("status")).toHaveText("Saved.");
  expect((await db.from("printers").select("enabled").eq("windows_name", "HP LaserJet").single()).data!.enabled).toBe(false);
});

test("colour cannot be switched on for a printer Windows says has no colour, even sent directly", async ({ page }) => {
  const name = `No colour PC ${Date.now()}`;
  await signIn(page, "owner");
  const pc = await pairOnPage(page, name);
  await pc.rpc("report_printers", { p_printers: [printer("Mono Laser", false, false), printer("PDF", false, false, "not_paper")] });
  const { data: rows } = await db.from("printers").select("id, windows_name").in("windows_name", ["Mono Laser", "PDF"]);
  const id = (n: string) => rows!.find((row) => row.windows_name === n)!.id;

  const colour = await page.request.post(`/api/my-shop/printers/${id("Mono Laser")}`, { data: { enabled: true, bw: true, colour: true, doubleSided: false } });
  expect(colour.status()).toBe(400);
  const pdf = await page.request.post(`/api/my-shop/printers/${id("PDF")}`, { data: { enabled: true, bw: true, colour: false, doubleSided: false } });
  expect(pdf.status()).toBe(400);
  const { data } = await db.from("printers").select("enabled").in("windows_name", ["Mono Laser", "PDF"]);
  expect(data!.every((row) => row.enabled === false)).toBe(true);
});

test("staff see the PC and printers but cannot pair, remove or change them", async ({ page }) => {
  await signIn(page, "staff");
  await page.goto("/shop/pc");
  await expect(page.getByRole("heading", { name: "PC and printers" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Sample PC" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Make a pairing code|Remove PC|Save|Use this suggestion/ })).toHaveCount(0);

  const { data: sample } = await db.from("printers").select("id, enabled").eq("windows_name", "Fake colour").single();
  const answer = await page.request.post(`/api/my-shop/printers/${sample!.id}`, { data: { enabled: false, bw: true, colour: false, doubleSided: false } });
  expect(answer.status()).toBe(403);
  expect((await db.from("printers").select("enabled").eq("id", sample!.id).single()).data!.enabled).toBe(sample!.enabled);
});

test("a printer can always be switched off, and a feature Windows no longer reports is unticked with a reason", async ({ page }) => {
  const { data: before } = await db.from("printers").select("id, enabled, can_bw, can_colour, can_double_sided, windows_colour").eq("windows_name", "Fake colour").single();
  expect(before!.can_colour).toBe(true);
  try {
    // The printer is saved for colour, but its PC stops reporting colour for it.
    await db.from("printers").update({ windows_colour: false }).eq("id", before!.id);
    await signIn(page, "owner");
    await page.goto("/shop/pc");
    const row = page.getByRole("region", { name: "Sample PC" }).getByRole("listitem", { name: "Fake colour" });
    await expect(row).toContainText("Windows no longer says this printer can print colour");
    await expect(row.getByLabel("Colour")).not.toBeChecked();
    await expect(row.getByLabel("Colour")).toBeDisabled();

    await row.getByLabel("Switched on").uncheck();
    await row.getByRole("button", { name: "Save" }).click();
    await expect(row.getByRole("status")).toContainText("Saved. Windows no longer says this printer can print colour");
    const { data: after } = await db.from("printers").select("enabled, can_colour").eq("id", before!.id).single();
    expect(after).toEqual({ enabled: false, can_colour: false });

    // Sent directly, switching off with colour still ticked also works.
    const direct = await page.request.post(`/api/my-shop/printers/${before!.id}`, { data: { enabled: false, bw: true, colour: true, doubleSided: false } });
    expect(direct.status()).toBe(200);
    expect((await direct.json()).unticked).toEqual(["colour"]);
  } finally {
    // Put the sample printer back as the seed made it, for the other tests.
    await db.from("printers").update({ enabled: before!.enabled, can_bw: before!.can_bw, can_colour: before!.can_colour, can_double_sided: before!.can_double_sided, windows_colour: before!.windows_colour }).eq("id", before!.id);
  }
});
