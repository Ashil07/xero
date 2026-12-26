// What a switched-on printer is doing, for the dashboard. No database here, so it is easy to test.
// It joins what the shop set on the dashboard (paused, busy) with what the PC last reported from Windows
// (problem), and whether the PC is online at all. The PC reports its printers once a minute.
import { isPrinterProblem, PRINTER_PROBLEM_MESSAGES } from "@print-shop/shared";
import { isOnline } from "./shop-status";

export type PrinterNow = {
  paused: boolean;
  busyUntil: string | null;
  /** What the PC last reported from Windows, such as "paused" or "no_paper". */
  problem: string | null;
  pcName: string;
  pcLastSeenAt: string | null;
};

export type PrinterState = { text: string; ready: boolean };

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function printerState(printer: PrinterNow, now: Date): PrinterState {
  if (printer.paused) return { text: "Paused here", ready: false };
  if (printer.busyUntil && Date.parse(printer.busyUntil) > now.getTime()) return { text: `Busy until ${time(printer.busyUntil)}`, ready: false };
  if (!isOnline(printer.pcLastSeenAt, now)) return { text: `${printer.pcName} is offline, so nothing prints`, ready: false };
  if (printer.problem && isPrinterProblem(printer.problem)) return { text: PRINTER_PROBLEM_MESSAGES[printer.problem], ready: false };
  return { text: "Printing orders", ready: true };
}
