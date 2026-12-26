// Acts like the shop's PC, so the customer side can be built without the real print program.
import type { JobStage } from "@print-shop/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { must } from "./local.ts";

type Job = { id: string; order_id: string; sheets: number[]; attempts: number };
export type Outcome = Extract<JobStage, "printed" | "failed" | "unsure">;
export type PrintedJob = Job & { printer: string; outcome: Outcome };

/** The printers of this PC only. The PC can also see those of other PCs in the shop, but may not print on them. */
export async function ownPrinters(pc: SupabaseClient): Promise<{ id: string; windows_name: string }[]> {
  const { session } = must(await pc.auth.getSession());
  return must(await pc.from("printers").select("id, windows_name, devices!inner (user_id)").eq("enabled", true).eq("devices.user_id", session!.user.id));
}

/** Prints one waiting job on each printer. Returns what it did. */
export async function printNextJobs(pc: SupabaseClient, outcome: Outcome = "printed", sheetMs = 0): Promise<PrintedJob[]> {
  const printers = await ownPrinters(pc);
  const done = await Promise.all(
    printers.map(async (printer): Promise<PrintedJob[]> => {
      const [job] = must(await pc.rpc("start_print_job", { p_printer_id: printer.id })) as Job[];
      if (!job) return [];
      await new Promise((resolve) => setTimeout(resolve, job.sheets.length * sheetMs));
      must(await pc.rpc("finish_print_job", { p_job_id: job.id, p_result: outcome, p_reason: "fake agent" }));
      return [{ ...job, printer: printer.windows_name, outcome }];
    }),
  );
  return done.flat();
}

/** Prints until nothing is waiting. */
export async function printEverything(pc: SupabaseClient): Promise<PrintedJob[]> {
  const all: PrintedJob[] = [];
  for (;;) {
    const jobs = await printNextJobs(pc);
    if (jobs.length === 0) return all;
    all.push(...jobs);
  }
}
