// What to send to Windows for one print job, and which printers the program may use.
// No Windows here, so it is easy to test.

/**
 * The only test printer a developer's copy may print to. It sends the pages to NUL, so nothing comes out.
 * A developer's copy prints on a real printer only if the real-printer switch names it (real-printers.ts).
 * The installed program never prints on a test printer.
 */
export const DEV_PRINTERS: readonly string[] = ["Test Shop Printer"];

export type PrinterToUse = { name: string; testOnly: boolean };

export const NOT_ALLOWED_REAL =
  "Not used: a developer's copy prints only on test printers, or on real printers named in PRINT_AGENT_REAL_PRINTERS.";

/** `realPrinters`: the real printers the real-printer switch names. It counts only in a developer's copy. */
export function mayPrintOn(
  printer: PrinterToUse,
  isPackaged: boolean,
  realPrinters: ReadonlySet<string> = new Set(),
): { ok: true } | { ok: false; reason: string } {
  if (isPackaged) {
    return printer.testOnly ? { ok: false, reason: "The installed program never prints on a test printer." } : { ok: true };
  }
  if (printer.testOnly) {
    return DEV_PRINTERS.includes(printer.name)
      ? { ok: true }
      : { ok: false, reason: `A developer's copy prints only on the test printer ${DEV_PRINTERS.join(", ")}.` };
  }
  return realPrinters.has(printer.name) ? { ok: true } : { ok: false, reason: NOT_ALLOWED_REAL };
}

/**
 * One job, as the print program needs it.
 * The print-ready PDF holds ONE copy. Sheets are numbered from 1 across ALL copies, copy after copy:
 * with 3 sheets in a copy, sheet 4 is the first sheet of the second copy.
 */
export type Job = {
  id: string;
  orderId: string;
  orderNumber: number;
  sheets: number[];
  /** Sheets across all copies. */
  sheetCount: number;
  copies: number;
  /** True if the job goes to a colour printer. */
  colour: boolean;
  /** The order's sheets with colour on them, counted across all copies like `sheets`. */
  colourSheets: number[];
  doubleSided: boolean;
};

/** The settings handed to the print library for one part of a job. */
export type PrintOptions = {
  printer: string;
  monochrome: boolean;
  side: "simplex" | "duplexlong";
  paperSize: "A4";
  scale: "noscale";
  /** Always 1: each copy is sent on its own, in order, so the pile comes out sorted. */
  copies: 1;
  pages?: string;
};

export type PrintPlan = { ok: true; parts: PrintOptions[] } | { ok: false; reason: string };

/**
 * What to send to Windows for a job, part by part, in printing order. Each part is pages of the one-copy PDF.
 * A whole copy is sent as the whole file. Refuses a job whose numbers do not add up, rather than guess.
 * On a colour printer, a mixed file is sent as separate black and white and colour parts, in order, so the
 * black and white sheets really print in black and white.
 */
export function printPlan(job: Job, printer: string): PrintPlan {
  if (!Number.isInteger(job.copies) || job.copies < 1 || job.sheetCount % job.copies !== 0) {
    return { ok: false, reason: "The order's sheets and copies do not match, so nothing was printed. Ask the developer to check the order." };
  }
  const perCopy = job.sheetCount / job.copies;
  const sheets = [...new Set(job.sheets)].sort((a, b) => a - b);
  if (sheets.length === 0 || sheets[0]! < 1 || sheets.at(-1)! > job.sheetCount) {
    return { ok: false, reason: "The job's sheets are not part of the order, so nothing was printed. Ask the developer to check the order." };
  }

  // Group the sheets in runs, keeping their order: a new run starts with each copy, and on a colour printer
  // also wherever the sheets change between black and white and colour.
  const colourSheets = new Set(job.colourSheets);
  const runs: { inCopy: number[]; colour: boolean }[] = [];
  let last: { copy: number; colour: boolean } | null = null;
  for (const sheet of sheets) {
    const copy = Math.floor((sheet - 1) / perCopy);
    const colour = job.colour && colourSheets.has(sheet);
    if (!last || last.copy !== copy || last.colour !== colour) runs.push({ inCopy: [], colour });
    runs.at(-1)!.inCopy.push(((sheet - 1) % perCopy) + 1);
    last = { copy, colour };
  }

  const base = {
    // Always named: without it, the print library would use the Windows default printer.
    printer,
    side: job.doubleSided ? ("duplexlong" as const) : ("simplex" as const),
    paperSize: "A4" as const,
    scale: "noscale" as const,
    copies: 1 as const,
  };
  return {
    ok: true,
    parts: runs.map(({ inCopy, colour }) => {
      const part = { ...base, monochrome: !colour };
      return inCopy.length === perCopy ? part : { ...part, pages: pageRange(inCopy, job.doubleSided) };
    }),
  };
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
