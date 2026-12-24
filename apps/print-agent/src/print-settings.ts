// What to send to Windows for one print job, and which printers the program may use.
// No Windows here, so it is easy to test.

/**
 * The only printer a developer's copy may print to. It sends the pages to NUL, so nothing comes out.
 * A developer's copy never prints on a real printer, and the installed program never prints on a test printer.
 */
export const DEV_PRINTERS: readonly string[] = ["Test Shop Printer"];

export type PrinterToUse = { name: string; testOnly: boolean };

export function mayPrintOn(printer: PrinterToUse, isPackaged: boolean): { ok: true } | { ok: false; reason: string } {
  if (isPackaged) {
    return printer.testOnly ? { ok: false, reason: "The installed program never prints on a test printer." } : { ok: true };
  }
  if (!printer.testOnly || !DEV_PRINTERS.includes(printer.name)) {
    return { ok: false, reason: `A developer's copy prints only on ${DEV_PRINTERS.join(", ")}, through the test switch.` };
  }
  return { ok: true };
}

/** One job, as the print program needs it. Sheets are numbered from 1 across the whole order. */
export type Job = {
  id: string;
  orderId: string;
  orderNumber: number;
  sheets: number[];
  sheetCount: number;
  colour: boolean;
  doubleSided: boolean;
};

/** The settings handed to the print library. Copies are already in the print-ready PDF, so always 1. */
export type PrintOptions = {
  printer: string;
  monochrome: boolean;
  side: "simplex" | "duplexlong";
  paperSize: "A4";
  scale: "noscale";
  copies: 1;
  pages?: string;
};

export function printOptions(job: Job, printer: string): PrintOptions {
  const options: PrintOptions = {
    // Always named: without it, the print library would use the Windows default printer.
    printer,
    monochrome: !job.colour,
    side: job.doubleSided ? "duplexlong" : "simplex",
    paperSize: "A4",
    scale: "noscale",
    copies: 1,
  };
  const everySheet = job.sheets.length === job.sheetCount && job.sheets.every((sheet, i) => sheet === i + 1);
  if (!everySheet) options.pages = pageRange(job.sheets, job.doubleSided);
  return options;
}

/** The PDF pages for some sheets, like "1-3,7". A both-sides sheet is two pages, so it is never split. */
export function pageRange(sheets: number[], doubleSided: boolean): string {
  const pages = [...new Set(sheets)].sort((a, b) => a - b).flatMap((sheet) => (doubleSided ? [sheet * 2 - 1, sheet * 2] : [sheet]));
  const parts: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const start = pages[i]!;
    while (i + 1 < pages.length && pages[i + 1] === pages[i]! + 1) i++;
    parts.push(start === pages[i] ? String(start) : `${start}-${pages[i]}`);
  }
  return parts.join(",");
}

/**
 * The name of the file on the PC. Windows shows it in its print queue, so it uses the order number,
 * never the customer's file name.
 */
export function jobFileName(job: Pick<Job, "id" | "orderNumber">): string {
  return `order-${job.orderNumber}-${job.id.slice(0, 8)}.pdf`;
}
