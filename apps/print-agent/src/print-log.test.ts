import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { afterRestart, readPrintLog, writePrintLog } from "./print-log.ts";

let folder: string;
let file: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "print-agent-"));
  file = path.join(folder, "print-log.json");
});
afterEach(() => rm(folder, { recursive: true, force: true }));

describe("the PC's print log", () => {
  it("starts empty and keeps what is written", async () => {
    expect(await readPrintLog(file)).toEqual({ printing: null, results: [] });
    const log = { printing: { jobId: "j1", printer: "Test Shop Printer", at: "2026-12-24T10:00:00Z" }, results: [] };
    await writePrintLog(file, log);
    expect(await readPrintLog(file)).toEqual(log);
  });

  it("refuses a damaged log instead of quietly forgetting a job", async () => {
    await writeFile(file, "{ not json");
    await expect(readPrintLog(file)).rejects.toThrow();
  });

  it("after a crash, a job that was printing becomes unsure, never printed again", () => {
    const crashed = { printing: { jobId: "j1", printer: "P", at: "t" }, results: [] };
    expect(afterRestart(crashed)).toEqual({
      printing: null,
      results: [{ jobId: "j1", result: "unsure", reason: "The print program stopped while this job was printing." }],
    });
  });

  it("keeps a result that was already known, instead of making it unsure", () => {
    const log = { printing: { jobId: "j1", printer: "P", at: "t" }, results: [{ jobId: "j1", result: "printed" as const, reason: null }] };
    expect(afterRestart(log).results).toEqual([{ jobId: "j1", result: "printed", reason: null }]);
  });

  it("changes nothing after a normal stop", () => {
    const log = { printing: null, results: [{ jobId: "j2", result: "failed" as const, reason: "jam" }] };
    expect(afterRestart(log)).toEqual(log);
  });
});
