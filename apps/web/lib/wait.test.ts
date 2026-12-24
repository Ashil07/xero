import { expect, test } from "vitest";
import { expectedMinutes, printNeeds, type WaitJob, type WaitPrinter } from "./wait";

const now = new Date("2026-12-24T10:00:00Z");
const bw: WaitPrinter = { id: "bw", bw: true, colour: false, doubleSided: false, working: true, busyUntil: null };
const colour: WaitPrinter = { ...bw, id: "colour", colour: true, doubleSided: true };
const order = { sheetCount: 30, colourSheets: [] as number[], doubleSided: false, mixedFileMode: "colour_printer" };
const wait = (changes: Partial<typeof order>, printers: WaitPrinter[], ahead: WaitJob[] = []) =>
  expectedMinutes(printNeeds({ ...order, ...changes }), printers, ahead, now);

test("the wait counts the sheets ahead on the shortest suitable queue", () => {
  expect(wait({}, [bw])).toBe(2);
  expect(wait({}, [bw], [{ printerId: "bw", sheets: 90 }])).toBe(8);
  expect(wait({}, [bw, colour], [{ printerId: "bw", sheets: 90 }])).toBe(2);
  expect(wait({ colourSheets: [1] }, [bw, colour], [{ printerId: "colour", sheets: 200 }])).toBe(20);
  expect(wait({ sheetCount: 1 }, [bw])).toBe(1);
});

test("in split mode the slower of the two parts counts", () => {
  const ahead = [{ printerId: "colour", sheets: 74 }];
  expect(wait({ colourSheets: [1], mixedFileMode: "split" }, [bw, colour], ahead)).toBe(5);
});

test("a printer that is busy adds its time, and one that is not working gives no guess", () => {
  expect(wait({}, [{ ...bw, busyUntil: "2026-12-24T10:06:00Z" }])).toBe(8);
  expect(wait({}, [{ ...bw, busyUntil: "2026-12-24T09:00:00Z" }])).toBe(2);
  expect(wait({}, [{ ...bw, working: false }])).toBeNull();
  expect(wait({ doubleSided: true }, [bw])).toBeNull();
});
