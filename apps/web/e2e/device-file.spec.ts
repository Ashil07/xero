import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { db } from "./local";

// The shop's PC gets a 5-minute link to a job's print-ready PDF, and nobody else does.
test.describe.configure({ mode: "serial" });

const PASSWORD = "sample-shop-only";
const made: string[] = [];
let orderId: string;
let jobId: string;

async function tokenOf(email: string, password = PASSWORD): Promise<string> {
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
  return data.session.access_token;
}

/** Runs the fake order script, as a person would: pnpm fake:order --online. Returns the order's id. */
function fakeOnlineOrder(): string {
  const printed = execFileSync(process.execPath, ["scripts/fake-order.ts", "--online", "--pages", "2"], {
    cwd: path.join(__dirname, "..", "..", ".."),
    encoding: "utf8",
  });
  const orderNumber = Number(/#(\d+)/.exec(printed)?.[1]);
  if (!orderNumber) throw new Error("The fake order script did not print an order number.");
  return String(orderNumber);
}

const ask = (request: APIRequestContext, id: string, token?: string) =>
  request.get(`/api/device/jobs/${id}/file`, { headers: token ? { authorization: `Bearer ${token}` } : {} });

test.beforeAll(async () => {
  // A paid order, queued for the sample shop's PC.
  const orderNumber = fakeOnlineOrder();
  const { data: order } = await db.from("orders").select("id, stage").eq("order_number", orderNumber).single();
  expect(order!.stage).toBe("queued");
  orderId = order!.id;
  const { data } = await db.from("print_jobs").select("id").eq("order_id", orderId).single();
  jobId = data!.id;
});

test.afterAll(async () => {
  await db.rpc("transition_order", { p_order_id: orderId, p_to: "cancelled", p_reason: "test finished" });
  for (const name of made) {
    const { data } = await db.from("devices").select("user_id").eq("name", name);
    for (const row of data ?? []) if (row.user_id) await db.auth.admin.deleteUser(row.user_id);
    await db.from("devices").delete().eq("name", name);
  }
});

test("the shop's PC gets a short link to the print-ready PDF and the hash to check it", async ({ request }) => {
  const answer = await ask(request, jobId, await tokenOf("pc@sample.test"));
  expect(answer.status()).toBe(200);
  expect(answer.headers()["cache-control"]).toBe("no-store");
  const { url, sha256, orderNumber } = await answer.json();
  expect(typeof orderNumber).toBe("number");

  const file = Buffer.from(await (await fetch(url)).arrayBuffer());
  expect(createHash("sha256").update(file).digest("hex")).toBe(sha256);
  expect(file.subarray(0, 5).toString()).toBe("%PDF-");
  // The link runs out after 5 minutes.
  const expires = JSON.parse(Buffer.from(new URL(url).searchParams.get("token")!.split(".")[1]!, "base64url").toString());
  expect(expires.exp - expires.iat).toBe(300);
});

test("shop members, strangers and other PCs get no link", async ({ request, page }) => {
  expect((await ask(request, jobId)).status()).toBe(401);
  expect((await ask(request, jobId, "not-a-real-login-token-at-all")).status()).toBe(401);
  // The owner is not a PC.
  expect((await ask(request, jobId, await tokenOf("owner@sample.test"))).status()).toBe(403);

  // Another PC of the same shop cannot take a job meant for the sample PC's printer.
  const name = `Other PC ${Date.now()}`;
  made.push(name);
  await page.goto("/shop/login");
  await page.getByLabel("Email").fill("owner@sample.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("/shop");
  const { code } = await (await page.request.post("/api/my-shop/devices", { data: { name } })).json();
  const login = await (await request.post("/api/devices/pair", { data: { code } })).json();
  expect((await ask(request, jobId, await tokenOf(login.email, login.password))).status()).toBe(403);

  // A job that does not exist.
  expect((await ask(request, crypto.randomUUID(), await tokenOf("pc@sample.test"))).status()).toBe(404);
});

test("no link once the job is no longer waiting to print", async ({ request }) => {
  const cancelled = await db.rpc("transition_order", { p_order_id: orderId, p_to: "cancelled", p_reason: "test" });
  expect(cancelled.error).toBeNull();
  expect((await ask(request, jobId, await tokenOf("pc@sample.test"))).status()).toBe(409);
});
