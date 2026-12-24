// Connects to the Supabase running on this computer, and only that one.
import { execSync } from "node:child_process";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Logins for the local sample shop. They do not exist anywhere else. */
export const SAMPLE_PASSWORD = "sample-shop-only";
export const SAMPLE_LOGINS = {
  owner: "owner@sample.test",
  staff: "staff@sample.test",
  device: "pc@sample.test",
} as const;

type LocalKeys = { url: string; publishableKey: string; secretKey: string };
let keys: LocalKeys | undefined;

export function localKeys(): LocalKeys {
  if (keys) return keys;
  let status: Record<string, string>;
  try {
    status = JSON.parse(execSync("pnpm exec supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    throw new Error("The local Supabase is not running. Open Docker Desktop, then run: pnpm db:start");
  }
  const { API_URL: url, PUBLISHABLE_KEY: publishableKey, SECRET_KEY: secretKey } = status;
  if (!url || !publishableKey || !secretKey) throw new Error("Could not read the local Supabase keys.");
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) throw new Error("These scripts only run on the local Supabase.");
  keys = { url, publishableKey, secretKey };
  return keys;
}

const options = { auth: { persistSession: false, autoRefreshToken: false } };

/** Acts as our server. */
export function serverClient(): SupabaseClient {
  const { url, secretKey } = localKeys();
  return createClient(url, secretKey, options);
}

/** Acts as someone at the sample shop, or as its PC. */
export async function loginAs(who: keyof typeof SAMPLE_LOGINS): Promise<SupabaseClient> {
  const { url, publishableKey } = localKeys();
  const client = createClient(url, publishableKey, { auth: { persistSession: false } });
  const { error } = await client.auth.signInWithPassword({ email: SAMPLE_LOGINS[who], password: SAMPLE_PASSWORD });
  if (error) throw new Error(`Could not log in as ${who}. Run "pnpm seed" first. (${error.message})`);
  return client;
}

type Answer = { data: unknown; error: { message: string } | null };

/** Returns the data, or stops with the database's message. */
export function must<R extends Answer>(result: R): NonNullable<Extract<R, { error: null }>["data"]> {
  if (result.error) throw new Error(result.error.message);
  if (result.data === null || result.data === undefined) throw new Error("The database returned nothing.");
  return result.data;
}
