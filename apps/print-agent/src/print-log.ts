// The PC's own record of printing, kept on disk so it survives a crash, a restart or lost internet.
// - "printing": the jobs about to go to Windows, one for each printer at most. Saved before anything is sent,
//   so after a crash the program knows those jobs may be half printed. They are then reported "unsure" and
//   never reprinted by themselves.
// - "results": how jobs ended, kept until the database has them.
import { readFile, rename, writeFile } from "node:fs/promises";

export type Result = { jobId: string; result: "printed" | "failed" | "unsure"; reason: string | null };
export type Printing = { jobId: string; printer: string; at: string };
export type PrintLog = { printing: Printing[]; results: Result[] };

export const STOPPED_REASON = "The print program stopped while this job was printing.";

export async function readPrintLog(file: string): Promise<PrintLog> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return { printing: [], results: [] };
  }
  // A damaged log must never be ignored quietly: it may hide a job that was printing.
  const log = JSON.parse(text) as { printing?: Printing | Printing[] | null; results?: Result[] };
  if (!Array.isArray(log.results)) throw new Error("The print log is damaged.");
  // Logs from before several printers kept one job, or null.
  const printing = Array.isArray(log.printing) ? log.printing : log.printing ? [log.printing] : [];
  return { printing, results: log.results };
}

export async function writePrintLog(file: string, log: PrintLog): Promise<void> {
  // A new file first, then swapped in, so a power cut never leaves half a log.
  await writeFile(`${file}.new`, JSON.stringify(log));
  await rename(`${file}.new`, file);
}

/** Adds an "unsure" result for each job, unless a result for it is already known. */
export function markUnsure(log: PrintLog, jobIds: string[]): PrintLog {
  const known = new Set(log.results.map((result) => result.jobId));
  const added = [...new Set(jobIds)].filter((id) => !known.has(id)).map((jobId): Result => ({ jobId, result: "unsure", reason: STOPPED_REASON }));
  return { printing: log.printing.filter((entry) => !jobIds.includes(entry.jobId)), results: [...log.results, ...added] };
}

/** After a restart: every job still marked "printing" stopped in the middle, so it becomes "unsure". */
export function afterRestart(log: PrintLog): PrintLog {
  return markUnsure(log, log.printing.map((entry) => entry.jobId));
}
