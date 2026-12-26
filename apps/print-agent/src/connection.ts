// The PC's link to the database, using its own login and the public key. The database's access rules apply.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ReportedPrinter } from "@print-shop/shared";
import type { SavedLogin } from "./pairing.ts";
import type { Answer, QueueDb, QueuePrinter } from "./print-queue.ts";
import type { Job } from "./print-settings.ts";
import { pulseFrom, type Pulse } from "./sign-of-life.ts";

export type Connection = {
  heartbeat(): Promise<Pulse>;
  reportPrinters(printers: ReportedPrinter[]): Promise<Pulse>;
  /** What the print queue needs. */
  queue: QueueDb;
  close(): Promise<void>;
};

export type Connected = { ok: true; connection: Connection } | { ok: false; pulse: Exclude<Pulse, "ok"> };

type Failure = { code?: string } | null;
const JOB_COLUMNS = "id, order_id, sheets, needs_colour, needs_double_sided, orders (order_number, sheet_count, settings, colour_sheets)";

/** Signs in as this PC. "removed" if the login no longer exists, because the owner removed the PC. */
export async function connect(login: SavedLogin, siteUrl: string): Promise<Connected> {
  const db = createClient(login.supabaseUrl, login.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: true },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) }) },
  });
  const signedIn = await signIn(db, login);
  if (signedIn !== "ok") return { ok: false, pulse: signedIn };

  // Which PC and shop this login is. Needed to find its printers and listen for its shop's jobs.
  const { data: user } = await db.auth.getUser();
  const me = await db.from("devices").select("id, shop_id").eq("user_id", user.user?.id ?? "").is("revoked_at", null).maybeSingle();
  if (me.error) return { ok: false, pulse: "no-internet" };
  if (!me.data) return { ok: false, pulse: "removed" };
  const { id: deviceId, shop_id: shopId } = me.data as { id: string; shop_id: string };

  // If the login ran out while the internet was down, sign in again once and retry.
  async function call<T extends { error: Failure }>(run: () => PromiseLike<T>): Promise<T | Exclude<Pulse, "ok">> {
    const first = await run();
    if (!first.error || !needsLogin(first.error)) return first;
    const again = await signIn(db, login);
    if (again !== "ok") return again;
    return run();
  }
  const pulse = async (run: () => PromiseLike<{ error: Failure }>): Promise<Pulse> => {
    const answer = await call(run);
    return typeof answer === "string" ? answer : pulseFrom(answer.error);
  };
  const failed = (answer: { error: Failure } | Exclude<Pulse, "ok">): Exclude<Answer, "ok"> | null =>
    typeof answer === "string" ? answer : answer.error ? (pulseFrom(answer.error) as Exclude<Answer, "ok">) : null;

  const queue: QueueDb = {
    async myPrinters() {
      const answer = await call(() => db.from("printers").select("id, windows_name, enabled, test_only").eq("device_id", deviceId).order("windows_name"));
      const problem = failed(answer);
      if (problem || typeof answer === "string") return problem ?? "no-internet";
      return (answer.data ?? []).map(
        (row): QueuePrinter => ({ id: row.id, name: row.windows_name, enabled: row.enabled, testOnly: row.test_only }),
      );
    },
    async myPrintingJobs() {
      const answer = await call(() =>
        db.from("print_jobs").select("id, printers!inner (device_id)").eq("stage", "printing").eq("printers.device_id", deviceId),
      );
      const problem = failed(answer);
      if (problem || typeof answer === "string") return problem ?? "no-internet";
      return (answer.data ?? []).map((row) => row.id as string);
    },
    async nextJobs(printerId, limit) {
      // The same rule start_print_job uses, including jobs stuck on a printer that cannot print now.
      const answer = await call(() => db.rpc("next_print_jobs", { p_printer_id: printerId, p_limit: limit }).select(JOB_COLUMNS));
      if (typeof answer !== "string" && answer.error?.code === "P0002") return "removed";
      const problem = failed(answer);
      if (problem || typeof answer === "string") return problem ?? "no-internet";
      return ((answer.data ?? []) as unknown as JobRow[]).map(toJob);
    },
    async startJob(printerId) {
      const answer = await call(() => db.rpc("start_print_job", { p_printer_id: printerId }));
      if (typeof answer !== "string" && answer.error?.code === "P0002") return "removed";
      const problem = failed(answer);
      if (problem || typeof answer === "string") return problem ?? "no-internet";
      const row = (answer.data as { id: string }[] | null)?.[0];
      if (!row) return null;
      // The job is now printing. Read its order number to name the file. Retry until it is known.
      for (let tries = 0; tries < 5; tries++) {
        const read = await call(() => db.from("print_jobs").select(JOB_COLUMNS).eq("id", row.id).single());
        if (typeof read !== "string" && read.data) return toJob(read.data);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      return "no-internet";
    },
    async finishJob(result) {
      const answer = await call(() => db.rpc("finish_print_job", { p_job_id: result.jobId, p_result: result.result, p_reason: result.reason }));
      if (typeof answer === "string") return answer;
      if (!answer.error) return "ok";
      // The database will never take this answer: the job is not this PC's, or it already ended another way.
      if (["P0002", "23514", "22023"].includes(answer.error.code ?? "")) return "refused";
      return "no-internet";
    },
    async fileLink(jobId) {
      for (let tries = 0; tries < 2; tries++) {
        const token = (await db.auth.getSession()).data.session?.access_token;
        let response: Response;
        try {
          response = await fetch(`${siteUrl}/api/device/jobs/${jobId}/file`, {
            headers: { authorization: `Bearer ${token ?? ""}` },
            signal: AbortSignal.timeout(30_000),
          });
        } catch {
          return { error: "No internet.", retry: true };
        }
        if (response.status === 401 && tries === 0) {
          await signIn(db, login);
          continue;
        }
        const body = (await response.json().catch(() => null)) as { url?: unknown; sha256?: unknown; error?: unknown } | null;
        if (response.ok && typeof body?.url === "string" && typeof body.sha256 === "string") return { url: body.url, sha256: body.sha256 };
        return { error: typeof body?.error === "string" ? body.error : "The file could not be found.", retry: response.status >= 500 };
      }
      return { error: "The PC is signed out.", retry: true };
    },
    onJobsChanged(run) {
      const channel = db
        .channel(`print-jobs-${shopId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "print_jobs", filter: `shop_id=eq.${shopId}` }, () => run())
        .subscribe();
      return () => void db.removeChannel(channel);
    },
  };

  return {
    ok: true,
    connection: {
      heartbeat: () => pulse(() => db.rpc("device_heartbeat")),
      reportPrinters: (printers) =>
        pulse(() =>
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
      queue,
      close: async () => {
        await db.removeAllChannels();
        await db.auth.signOut({ scope: "local" });
      },
    },
  };
}

export type JobRow = {
  id: string;
  order_id: string;
  sheets: number[];
  needs_colour: boolean;
  needs_double_sided: boolean;
  orders: unknown;
};

/** Turns a print_jobs row, with its order, into a job. Exported for tests. */
export function toJob(row: JobRow): Job {
  const order = row.orders as { order_number: number; sheet_count: number; settings: { copies?: unknown } | null; colour_sheets?: number[] | null };
  // The print-ready PDF holds one copy. A missing or odd number is passed on as is, and the job is refused.
  const copies = typeof order.settings?.copies === "number" ? order.settings.copies : 0;
  return {
    id: row.id,
    orderId: row.order_id,
    orderNumber: order.order_number,
    sheets: row.sheets,
    sheetCount: order.sheet_count,
    copies,
    colour: row.needs_colour,
    colourSheets: order.colour_sheets ?? [],
    doubleSided: row.needs_double_sided,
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
