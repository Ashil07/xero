import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const FILE_BUCKET = "order-files";

let client: SupabaseClient | undefined;

/** Uses the secret key, which skips the database's access rules. Check who is asking before using it. */
export function serverDb(): SupabaseClient {
  client ??= createClient(supabaseUrl(), required("SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

export function supabaseUrl(): string {
  return required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
}

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name} is missing. See .env.example.`);
  return value;
}
