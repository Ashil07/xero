# Print test (step S1): results

**Status: the code works, but S1 is not done yet.** Every print so far went to a pretend printer that throws the output away. S1 is done only when the shop's real printer passes the checklist below.

## What was used

| | |
| --- | --- |
| Date | 24 Dec 2026 |
| Windows | Windows 11 Home Single Language, version 10.0.26300 |
| Node.js | 22.18.0 (the guide asks for 24; the repo accepts 22.18 and up) |
| pdf-to-printer | 5.8.1, which bundles SumatraPDF 3.4.6 (32-bit) |
| pdf-lib | 1.17.1 |
| Printer | "Test Shop Printer": a pretend printer, Microsoft PCL6 Class Driver, port `NUL` (output is thrown away) |
| Real printer model | Not tested yet |

## Commands

Run these from the repo root.

| Command | What it does |
| --- | --- |
| `pnpm --filter @print-shop/print-agent print:make-pdf` | Makes `apps/print-agent/out/print-test.pdf`: 3 A4 pages, each with a large page number, a red circle, a green square, a blue triangle and a thin border 10 mm from each edge. Git ignores `out/`. |
| `pnpm --filter @print-shop/print-agent print:list` | Lists the printers on this PC and marks the one the test may use. |
| `pnpm --filter @print-shop/print-agent print:pdf out/print-test.pdf --printer "Test Shop Printer" --colour bw --sides one` | Prints the PDF. `--colour` is `bw` or `colour`. `--sides` is `one` or `both`. Paper is always A4, at true size. |

## What worked

- Listing printers. It found Test Shop Printer, OneNote (Desktop), Microsoft Print to PDF and Fax.
- The test PDF is 3 pages, each exactly 210 × 297 mm.
- Windows accepted all four jobs without an error, and the queue was empty afterwards:
  - black and white, one side (`monochrome: true`, `side: simplex`)
  - black and white, both sides (`monochrome: true`, `side: duplexlong`)
  - colour, one side (`monochrome: false`, `side: simplex`)
  - colour, both sides (`monochrome: false`, `side: duplexlong`)
- The print command refuses, before anything reaches Windows: no printer name, any printer except Test Shop Printer, a wrong `--colour` or `--sides` value, and a missing file.
- 7 unit tests cover how choices become printer settings (`src/print-test/settings.test.ts`).

## What did not work, or was not proven

- **Nothing was checked on paper.** The pretend printer sends its output to `NUL`, so we do not know whether pages come out in order, with nothing cut off at the edges.
- **Colour and both sides were not really tested.** Windows reports that Test Shop Printer supports neither (`Color: False`, `DuplexingMode: OneSided`), yet it accepted both kinds of jobs without an error. **A printer can quietly ignore settings it does not support.** "Windows accepted the job" does not prove the settings were used.
- **The import in the pdf-to-printer docs does not work in plain Node.** `import { print } from "pdf-to-printer"` fails, because the package is CommonJS. Use `import pdfToPrinter from "pdf-to-printer"`, then `pdfToPrinter.print(...)`.

## Things the real print program (P2 onwards) must handle

- **For step P3:** the Windows print queue shows the full file name of each job. Akanksha saw this when she paused Test Shop Printer and the job waited in its queue. So the print program must name each file on the PC by its order number, never by the customer's file name.
- If no `printer` is given, pdf-to-printer prints to the **Windows default printer**. Always pass the printer name.
- Read each printer's real abilities (colour, both sides) from Windows, and offer only those. Do not trust that a setting was used just because the job was accepted.
- pdf-to-printer only works on Windows. Importing it is safe anywhere, because it checks the system only when a function is called, so the Linux GitHub checks still pass.
- The licence of the bundled SumatraPDF still needs checking before we sell the program (see "Still open" in the build guide).

## Checklist for the shop's real printer

1. Add the printer's exact Windows name to `ALLOWED_PRINTERS` in `src/print-test/settings.ts`. Get the name from `print:list`.
2. Run `print:make-pdf`, then `print:pdf` with each setting below, and check the paper.

- [ ] Black and white, one side
- [ ] Black and white, both sides
- [ ] Colour, if the printer has it
- [ ] All pages, in order, with all four border lines visible on every page

Then fill in the printer model above and update this file.
