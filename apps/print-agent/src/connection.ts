// The PC's link to the database, using its own login and the public key. The database's access rules apply.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ReportedPrinter } from "@print-shop/shared";
import type { SavedLogin } from "./pairing.ts";
import { pulseFrom, type Pulse } from "./sign-of-life.ts";

export type Connection = {
  heartbeat(): Promise<Pulse>;
  reportPrinters(printers: ReportedPrinter[]): Promise<Pulse>;
  close(): Promise<void>;
};

export type Connected = { ok: true; connection: Connection } | { ok: false; pulse: Exclude<Pulse, "ok"> };

/** Signs in as this PC. "removed" if the login no longer exists, because the owner removed the PC. */
export async function connect(login: SavedLogin): Promise<Connected> {
  const db = createClient(login.supabaseUrl, login.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: true },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) }) },
  });
  const signedIn = await signIn(db, login);
  if (signedIn !== "ok") return { ok: false, pulse: signedIn };

  // If the login ran out while the internet was down, sign in again once and retry.
  const call = async (run: () => PromiseLike<{ error: { code?: string } | null }>): Promise<Pulse> => {
    const { error } = await run();
    if (!error || !needsLogin(error)) return pulseFrom(error);
    const again = await signIn(db, login);
    if (again !== "ok") return again;
    return pulseFrom((await run()).error);
  };

  return {
    ok: true,
    connection: {
      heartbeat: () => call(() => db.rpc("device_heartbeat")),
      reportPrinters: (printers) =>
        call(() =>
          db.rpc("report_printers", {
            p_printers: printers.map((printer) => ({
              name: printer.name,
              colour: printer.colour,
              double_sided: printer.doubleSided,
              problem: printer.problem,
              test_only: printer.testOnly,
            })),
          }),
        ),
      close: async () => {
        await db.auth.signOut({ scope: "local" });
      },
    },
  };
}

async function signIn(db: SupabaseClient, login: SavedLogin): Promise<Pulse> {
  try {
    const { error } = await db.auth.signInWithPassword({ email: login.email, password: login.password });
    if (!error) return "ok";
    if (error.code === "invalid_credentials" || error.code === "user_not_found" || error.code === "user_banned") return "removed";
    return "no-internet";
  } catch {
    return "no-internet";
  }
}

/** The database turned the call away because the login ran out, not because of what was asked. */
function needsLogin(error: { code?: string }): boolean {
  return error.code === "42501" || error.code === "PGRST301" || error.code === "PGRST303";
}
