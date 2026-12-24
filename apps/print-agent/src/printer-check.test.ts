import { describe, expect, it } from "vitest";
import { checkPrinter } from "./printer-check.ts";
import { readWindowsPrinters, type WindowsPrinter } from "./windows-printers.ts";

// What Windows 11 listed on the development laptop on 24 Dec 2026.
const LAPTOP = `[
{"name":"Test Shop Printer","port":"NUL","driver":"Microsoft PCL6 Class Driver","offline":false,"status":2,"error":0,"colour":false,"doubleSided":false,"a4":true},
{"name":"OneNote (Desktop)","port":"nul:","driver":"Send to Microsoft OneNote 16 Driver","offline":false,"status":2,"error":0,"colour":true,"doubleSided":false,"a4":true},
{"name":"Microsoft Print to PDF","port":"PORTPROMPT:","driver":"Microsoft Print To PDF","offline":false,"status":2,"error":0,"colour":true,"doubleSided":false,"a4":true},
{"name":"Fax","port":"SHRFAX:","driver":"Microsoft Shared Fax Driver","offline":false,"status":2,"error":0,"colour":null,"doubleSided":null,"a4":true}
]`;

const laser = (change: Partial<WindowsPrinter> = {}): WindowsPrinter => ({
  name: "HP LaserJet M1136",
  port: "USB001",
  driver: "HP LaserJet Professional M1136 MFP",
  offline: false,
  status: 3,
  error: 2,
  colour: false,
  doubleSided: true,
  a4: true,
  ...change,
});

describe("reading what Windows lists", () => {
  it("reads the development laptop's printers", () => {
    const printers = readWindowsPrinters(LAPTOP);
    expect(printers.map((printer) => printer.name)).toEqual(["Test Shop Printer", "OneNote (Desktop)", "Microsoft Print to PDF", "Fax"]);
    expect(printers[3]!.colour).toBeNull();
  });

  it("copes with an empty list and the mark some Windows versions put at the start", () => {
    expect(readWindowsPrinters("[]")).toEqual([]);
    expect(readWindowsPrinters("﻿[]")).toEqual([]);
  });

  it("refuses anything that is not a list of named printers", () => {
    expect(() => readWindowsPrinters("{}")).toThrow();
    expect(() => readWindowsPrinters('[{"port":"USB001"}]')).toThrow();
    expect(() => readWindowsPrinters("not json")).toThrow();
  });
});

describe("why a printer cannot be used", () => {
  it("none of the laptop's printers print on paper", () => {
    const problems = readWindowsPrinters(LAPTOP).map((printer) => checkPrinter(printer).problem);
    expect(problems).toEqual(["not_paper", "not_paper", "not_paper", "fax"]);
  });

  it("a real printer with nothing wrong is ready, with what it can do", () => {
    expect(checkPrinter(laser())).toEqual({ name: "HP LaserJet M1136", colour: false, doubleSided: true, problem: null, testOnly: false, passingProblem: null });
  });

  it("a printer without A4 can never be used", () => {
    expect(checkPrinter(laser({ a4: false })).problem).toBe("no_a4");
  });

  it("does not call a printer unusable just because Windows could not list its paper", () => {
    expect(checkPrinter(laser({ a4: null })).problem).toBeNull();
  });

  it("names each problem someone can fix", () => {
    expect(checkPrinter(laser({ offline: true })).problem).toBe("offline");
    expect(checkPrinter(laser({ status: 7 })).problem).toBe("offline");
    expect(checkPrinter(laser({ error: 9 })).problem).toBe("offline");
    expect(checkPrinter(laser({ status: 8 })).problem).toBe("paused");
    expect(checkPrinter(laser({ error: 4 })).problem).toBe("no_paper");
    expect(checkPrinter(laser({ error: 8 })).problem).toBe("paper_jam");
    expect(checkPrinter(laser({ error: 7 })).problem).toBe("door_open");
    expect(checkPrinter(laser({ error: 6 })).problem).toBe("no_toner");
    expect(checkPrinter(laser({ status: 9 })).problem).toBe("error");
    expect(checkPrinter(laser({ error: 11 })).problem).toBe("error");
  });

  it("low paper or low toner is only a warning, not a stop", () => {
    expect(checkPrinter(laser({ error: 3 })).problem).toBeNull();
    expect(checkPrinter(laser({ error: 5 })).problem).toBeNull();
  });

  it("a lasting problem wins over a passing one", () => {
    expect(checkPrinter(laser({ port: "FILE:", offline: true })).problem).toBe("not_paper");
  });

  it("keeps a passing problem apart, even when a lasting one is shown", () => {
    // Test Shop Printer while paused in Windows: it sends pages to NUL, and it is paused.
    expect(checkPrinter(laser({ port: "NUL", status: 8 }))).toMatchObject({ problem: "not_paper", passingProblem: "paused" });
    expect(checkPrinter(laser()).passingProblem).toBeNull();
  });

  it("never claims colour or both sides when Windows could not say", () => {
    const unsure = checkPrinter(laser({ colour: null, doubleSided: null }));
    expect(unsure.colour).toBe(false);
    expect(unsure.doubleSided).toBe(false);
  });
});
