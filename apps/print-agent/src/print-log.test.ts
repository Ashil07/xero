import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { afterRestart, markUnsure, readPrintLog, STOPPED_REASON, writePrintLog } from "./print-log.ts";

let folder: string;
let file: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "print-agent-"));
  file = path.join(folder, "print-log.json");
});
afterEach(() => rm(folder, { recursive: true, force: true }));

const entry = (jobId: string, printer = "P") => ({ jobId, printer, at: "2026-12-24T10:00:00Z" });

describe("the PC's print log", () => {
  it("starts empty and keeps what is written", async () => {
    expect(await readPrintLog(file)).toEqual({ printing: [], results: [] });
    const log = { printing: [entry("j1", "Test Shop Printer")], results: [] };
    await writePrintLog(file, log);
    expect(await readPrintLog(file)).toEqual(log);
  });

  it("reads a log from before several printers", async () => {
    await writeFile(file, JSON.stringify({ printing: entry("j1"), results: [] }));
    expect(await readPrintLog(file)).toEqual({ printing: [entry("j1")], results: [] });
    await writeFile(file, JSON.stringify({ printing: null, results: [] }));
    expect(await readPrintLog(file)).toEqual({ printing: [], results: [] });
  });

  it("refuses a damaged log instead of quietly forgetting a job", async () => {
    await writeFile(file, "{ not json");
    await expect(readPrintLog(file)).rejects.toThrow();
  });

  it("after a crash, every job that was printing becomes unsure, never printed again", () => {
    expect(afterRestart({ printing: [entry("j1", "A"), entry("j2", "B")], results: [] })).toEqual({
      printing: [],
      results: [
        { jobId: "j1", result: "unsure", reason: STOPPED_REASON },
        { jobId: "j2", result: "unsure", reason: STOPPED_REASON },
      ],
    });
  });

  it("keeps a result that was already known, instead of making it unsure", () => {
    const log = { printing: [entry("j1")], results: [{ jobId: "j1", result: "printed" as const, reason: null }] };
    expect(afterRestart(log).results).toEqual([{ jobId: "j1", result: "printed", reason: null }]);
  });

  it("marks jobs the database says were printing unsure, once each", () => {
    const log = markUnsure({ printing: [], results: [] }, ["j3", "j3"]);
    expect(log.results).toEqual([{ jobId: "j3", result: "unsure", reason: STOPPED_REASON }]);
    expect(markUnsure(log, ["j3"]).results).toHaveLength(1);
  });

  it("changes nothing after a normal stop", () => {
    const log = { printing: [], results: [{ jobId: "j2", result: "failed" as const, reason: "jam" }] };
    expect(afterRestart(log)).toEqual(log);
  });
});
