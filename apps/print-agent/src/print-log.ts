// The PC's own record of printing, kept on disk so it survives a crash, a restart or lost internet.
// - "printing": the job about to go to Windows. Saved before anything is sent, so after a crash
//   the program knows that job may be half printed. It is then reported "unsure" and never reprinted by itself.
// - "results": how jobs ended, kept until the database has them.
import { readFile, rename, writeFile } from "node:fs/promises";

export type Result = { jobId: string; result: "printed" | "failed" | "unsure"; reason: string | null };
export type PrintLog = { printing: { jobId: string; printer: string; at: string } | null; results: Result[] };

const EMPTY: PrintLog = { printing: null, results: [] };

export async function readPrintLog(file: string): Promise<PrintLog> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return structuredClone(EMPTY);
  }
  // A damaged log must never be ignored quietly: it may hide a job that was printing.
  const log = JSON.parse(text) as PrintLog;
  if (!Array.isArray(log.results)) throw new Error("The print log is damaged.");
  return { printing: log.printing ?? null, results: log.results };
}

export async function writePrintLog(file: string, log: PrintLog): Promise<void> {
  // A new file first, then swapped in, so a power cut never leaves half a log.
  await writeFile(`${file}.new`, JSON.stringify(log));
  await rename(`${file}.new`, file);
}

/**
 * After a restart: a job still marked "printing" stopped in the middle. It becomes an "unsure" result,
 * so the shopkeeper decides. Returns the log to save.
 */
export function afterRestart(log: PrintLog): PrintLog {
  if (!log.printing) return log;
  const already = log.results.some((result) => result.jobId === log.printing!.jobId);
  return {
    printing: null,
    results: already
      ? log.results
      : [...log.results, { jobId: log.printing.jobId, result: "unsure", reason: "The print program stopped while this job was printing." }],
  };
}
