// Sends one file to Windows and watches the Windows print queue until it has gone.
// Only print-queue.ts calls this, after mayPrintOn has allowed the printer.
import { execFile } from "node:child_process";
// pdf-to-printer is an older CommonJS package, so Node needs a default import here.
import pdfToPrinter from "pdf-to-printer";
import type { PrintOptions } from "./print-settings.ts";

/** Hands the file to Windows. Resolves when Windows has taken it, not when paper is out. */
export async function sendToWindows(file: string, options: PrintOptions): Promise<void> {
  await pdfToPrinter.print(file, options);
}

// Fixed script. The printer and document come in as settings, never as part of the script,
// so a printer name can never run as code.
const QUEUE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$jobs = @(Get-PrintJob -PrinterName $env:PRINT_AGENT_PRINTER |
  Where-Object { $_.DocumentName.Contains($env:PRINT_AGENT_DOCUMENT) } |
  ForEach-Object { [string]$_.JobStatus })
ConvertTo-Json -InputObject $jobs -Compress
`;

/** The Windows status of each queued job whose document name contains `document`. */
export function windowsQueue(printer: string, document: string): Promise<string[]> {
  const encoded = Buffer.from(QUEUE_SCRIPT, "utf16le").toString("base64");
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { timeout: 30_000, windowsHide: true, env: { ...process.env, PRINT_AGENT_PRINTER: printer, PRINT_AGENT_DOCUMENT: document } },
      (error, stdout) => {
        if (error) return reject(new Error("Windows did not show its print queue."));
        try {
          const list: unknown = JSON.parse(stdout.replace(/^﻿/, "") || "[]");
          resolve(Array.isArray(list) ? list.map(String) : []);
        } catch {
          reject(new Error("Windows showed its print queue in a way the program does not understand."));
        }
      },
    );
  });
}

const PROBLEM = /error|paperout|offline|userintervention|blocked|deleted|deleting/i;

export type QueueEnd = { result: "printed" } | { result: "failed"; reason: string };

/**
 * Waits until the job has left the Windows queue. "printed" if it left without a problem.
 * If Windows showed a problem on the way, such as a jam or no paper, it is "failed", so the shopkeeper
 * checks the paper and reprints from the missing page. It never gives up waiting: a job is never sent twice.
 */
export async function waitForQueue(listJobs: () => Promise<string[]>, wait: (ms: number) => Promise<void>, everyMs = 2000): Promise<QueueEnd> {
  let problem: string | null = null;
  for (;;) {
    let statuses: string[];
    try {
      statuses = await listJobs();
    } catch {
      await wait(everyMs);
      continue;
    }
    const bad = statuses.find((status) => PROBLEM.test(status));
    if (bad && !problem) problem = bad;
    if (statuses.length === 0) {
      return problem ? { result: "failed", reason: `Windows reported a problem while printing (${problem}). Check the paper.` } : { result: "printed" };
    }
    await wait(everyMs);
  }
}
