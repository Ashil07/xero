import { describe, expect, it } from "vitest";
import { waitForQueue } from "./windows-print.ts";

/** A pretend Windows queue that shows each list in turn. */
function queue(...lists: (string[] | Error)[]) {
  let i = 0;
  let waits = 0;
  return {
    listJobs: async () => {
      const next = lists[Math.min(i++, lists.length - 1)]!;
      if (next instanceof Error) throw next;
      return next;
    },
    wait: async () => void waits++,
    waits: () => waits,
  };
}

describe("watching the Windows print queue", () => {
  it("is printed when the job leaves the queue without a problem", async () => {
    const q = queue(["Spooling"], ["Printing"], ["Printing"], []);
    expect(await waitForQueue(q.listJobs, q.wait)).toEqual({ result: "printed" });
    expect(q.waits()).toBe(3);
  });

  it("is printed at once if Windows already finished", async () => {
    const q = queue([]);
    expect(await waitForQueue(q.listJobs, q.wait)).toEqual({ result: "printed" });
  });

  it("is failed if Windows showed a problem, even after it was fixed", async () => {
    const q = queue(["Printing"], ["Error, Printing, PaperOut"], ["Printing"], []);
    const end = await waitForQueue(q.listJobs, q.wait);
    expect(end.result).toBe("failed");
    expect(end).toMatchObject({ reason: expect.stringContaining("PaperOut") });
  });

  it("is failed if someone cancelled it in Windows", async () => {
    const q = queue(["Deleting"], []);
    expect((await waitForQueue(q.listJobs, q.wait)).result).toBe("failed");
  });

  it("keeps waiting while Windows does not answer, and never gives up on a job", async () => {
    const q = queue(new Error("no answer"), new Error("no answer"), ["Paused"], ["Paused"], ["Printing"], []);
    expect(await waitForQueue(q.listJobs, q.wait)).toEqual({ result: "printed" });
    expect(q.waits()).toBe(5);
  });
});
