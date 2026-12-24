// Why an order is still waiting to print, in words for the shopkeeper. No database here, so it is easy to test.
// It follows the same rule as the database (start_print_job): a job never sent to a printer may move to another
// suitable printer when its own cannot print, but a reprint stays on its printer.
import { PRINTER_PROBLEM_MESSAGES, isPrinterProblem } from "@print-shop/shared";
import { isOnline } from "./shop-status";

export type WaitingJob = { printerId: string | null; colour: boolean; doubleSided: boolean; attempts: number };
export type ShopPrinter = {
  id: string;
  name: string;
  deviceId: string;
  enabled: boolean;
  paused: boolean;
  busyUntil: string | null;
  bw: boolean;
  colour: boolean;
  doubleSided: boolean;
  problem: string | null;
};
export type ShopDevice = { id: string; name: string; lastSeenAt: string | null; removed: boolean };

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function waitReason(job: WaitingJob, printers: ShopPrinter[], devices: ShopDevice[], now: Date): string {
  const deviceOf = (printer: ShopPrinter) => devices.find((device) => device.id === printer.deviceId);
  const canPrintNow = (printer: ShopPrinter) => {
    const device = deviceOf(printer);
    return printer.enabled && !!device && !device.removed && isOnline(device.lastSeenAt, now);
  };
  const suits = (printer: ShopPrinter) => (job.colour ? printer.colour : printer.bw) && (printer.doubleSided || !job.doubleSided);

  const own = printers.find((printer) => printer.id === job.printerId);
  if (own && canPrintNow(own)) {
    if (own.paused) return `${own.name} is paused.`;
    if (own.busyUntil && Date.parse(own.busyUntil) > now.getTime()) return `${own.name} is busy until ${time(own.busyUntil)}.`;
    if (own.problem && isPrinterProblem(own.problem)) return `${own.name}: ${PRINTER_PROBLEM_MESSAGES[own.problem]}`;
    return `Waiting for ${own.name}.`;
  }

  let why = "No printer has been chosen for it yet.";
  if (own) {
    const device = deviceOf(own);
    if (!device || device.removed) why = `The PC with ${own.name} was removed.`;
    else if (!own.enabled) why = `${own.name} is switched off.`;
    else why = `${device.name} is offline.`;
  }
  if (own && job.attempts > 0) return `${why} It is a reprint, so it waits for ${own.name}.`;

  const instead = printers.find((printer) => printer.id !== own?.id && canPrintNow(printer) && suits(printer));
  if (instead) return `${why} It will print on ${instead.name}${own ? " instead" : ""}.`;
  const kind = `${job.colour ? "colour" : "black and white"}${job.doubleSided ? " on both sides" : ""}`;
  return `${why} No switched-on printer that can print ${kind} is online. Switch one on in PC and printers, and keep the print program open.`;
}
