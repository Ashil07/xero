/** A guess for an ordinary shop printer. */
const SHEETS_PER_MINUTE = 15;

export type WaitPrinter = {
  id: string;
  bw: boolean;
  colour: boolean;
  doubleSided: boolean;
  /** Its PC is online, and the shopkeeper has not paused it. */
  working: boolean;
  busyUntil: string | null;
};
/** Something that still has to print. printerId is null until a printer is chosen. */
export type WaitJob = { printerId: string | null; sheets: number };
export type PrintNeed = WaitJob & { colour: boolean; doubleSided: boolean };

/** What an order will ask of the printers. Must agree with create_jobs in the database. */
export function printNeeds(order: {
  sheetCount: number;
  colourSheets: number[];
  doubleSided: boolean;
  mixedFileMode: string;
}): PrintNeed[] {
  const colour = order.colourSheets.length;
  const bw = order.sheetCount - colour;
  const need = (isColour: boolean, sheets: number) => ({ printerId: null, sheets, colour: isColour, doubleSided: order.doubleSided });
  if (colour > 0 && bw > 0 && order.mixedFileMode === "split") return [need(true, colour), need(false, bw)];
  return [need(colour > 0, order.sheetCount)];
}

/** Roughly how long until everything is printed. Null if a printer that is needed is not working now. */
export function expectedMinutes(needs: PrintNeed[], printers: WaitPrinter[], ahead: WaitJob[], now: Date): number | null {
  let longest = 0;
  for (const need of needs) {
    const suitable = printers.filter(
      (printer) =>
        printer.working &&
        (need.printerId === null || need.printerId === printer.id) &&
        (need.colour ? printer.colour : printer.bw) &&
        (printer.doubleSided || !need.doubleSided),
    );
    if (suitable.length === 0) return null;
    const minutes = suitable.map((printer) => {
      const sheets = ahead.filter((job) => job.printerId === printer.id).reduce((sum, job) => sum + job.sheets, need.sheets);
      const busy = printer.busyUntil ? Math.max(0, Date.parse(printer.busyUntil) - now.getTime()) / 60_000 : 0;
      return busy + sheets / SHEETS_PER_MINUTE;
    });
    longest = Math.max(longest, Math.min(...minutes));
  }
  // A long wait is only a guess, so it is shown in steps of 5.
  return longest > 10 ? Math.ceil(longest / 5) * 5 : Math.max(1, Math.ceil(longest));
}
