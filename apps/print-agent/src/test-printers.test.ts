import { describe, expect, it } from "vitest";
import type { ReportedPrinter } from "@print-shop/shared";
import { applyTestSwitch, readTestSwitch } from "./test-printers.ts";

const dev = { isPackaged: false, siteUrl: "http://localhost:3000" };
const windows: ReportedPrinter[] = [
  { name: "Test Shop Printer", colour: false, doubleSided: false, problem: "not_paper", testOnly: false },
  { name: "Fax", colour: false, doubleSided: false, problem: "fax", testOnly: false },
];

describe("the test switch", () => {
  it("is off unless set", () => {
    expect(readTestSwitch(undefined, dev)).toEqual({ state: "off" });
    expect(readTestSwitch("  ", dev)).toEqual({ state: "off" });
    expect(applyTestSwitch(windows, { state: "off" }).printers).toEqual(windows);
  });

  it("can never be turned on in the installed program", () => {
    const installed = readTestSwitch("Test Shop Printer=colour", { isPackaged: true, siteUrl: "http://localhost:3000" });
    expect(installed.state).toBe("refused");
    expect(applyTestSwitch(windows, installed).printers).toEqual(windows);
  });

  it("can never be turned on with a real website, even in a developer's copy", () => {
    expect(readTestSwitch("Test Shop Printer", { isPackaged: false, siteUrl: "https://printshop.example" }).state).toBe("refused");
  });

  it("lets the developer choose what each test printer pretends to do", () => {
    const on = readTestSwitch("Test Shop Printer=colour,both-sides; Microsoft Print to PDF=bw", dev);
    expect(on).toEqual({
      state: "on",
      printers: new Map([
        ["Test Shop Printer", { colour: true, doubleSided: true }],
        ["Microsoft Print to PDF", { colour: false, doubleSided: false }],
      ]),
    });
  });

  it("a name alone means black and white, one side", () => {
    expect(readTestSwitch("Test Shop Printer", dev)).toEqual({ state: "on", printers: new Map([["Test Shop Printer", { colour: false, doubleSided: false }]]) });
  });

  it("refuses a feature it does not know, rather than guess", () => {
    expect(readTestSwitch("Test Shop Printer=color", dev).state).toBe("invalid");
    expect(readTestSwitch("=colour", dev).state).toBe("invalid");
  });

  it("marks the chosen printer test only and usable, with the pretend features", () => {
    const { printers, notFound } = applyTestSwitch(windows, readTestSwitch("Test Shop Printer=colour", dev));
    expect(printers[0]).toEqual({ name: "Test Shop Printer", colour: true, doubleSided: false, problem: null, testOnly: true });
    expect(printers[1]).toEqual(windows[1]);
    expect(notFound).toEqual([]);
  });

  it("keeps a problem Windows reports for the test printer, such as being paused", () => {
    const paused: ReportedPrinter[] = [{ name: "Test Shop Printer", colour: false, doubleSided: false, problem: "paused", testOnly: false }];
    const { printers } = applyTestSwitch(paused, readTestSwitch("Test Shop Printer", dev));
    expect(printers[0]).toMatchObject({ problem: "paused", testOnly: true });
  });

  it("says when a named printer is not in Windows", () => {
    expect(applyTestSwitch(windows, readTestSwitch("Test Shop Printr", dev)).notFound).toEqual(["Test Shop Printr"]);
  });
});
