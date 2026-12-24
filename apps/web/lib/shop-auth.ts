import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseUrl } from "./server-db";

/**
 * Talks to the database as the shop member who is signed in, using their login cookie.
 * The database's access rules apply, so a member can only ever reach their own shop.
 * Make a new one for every request.
 */
export async function memberDb(): Promise<SupabaseClient> {
  const cookieStore = await cookies();
  return createServerClient(supabaseUrl(), publishableKey(), {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Pages cannot set cookies. proxy.ts refreshes the login for /shop pages instead.
        }
      },
    },
  });
}

/** The public key. It is safe in the browser: the database's access rules still apply. */
export function publishableKey(): string {
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!key) throw new Error("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is missing. See .env.example.");
  return key;
}
