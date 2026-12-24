import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deleteCopy, downloadChecked } from "./downloads.ts";

const PDF = Buffer.from("%PDF-1.7 pretend print-ready file ".repeat(50));
const SHA = createHash("sha256").update(PDF).digest("hex");

/** A pretend file store that understands "range", like the real one. */
function store(body = PDF) {
  const asked: (string | null)[] = [];
  const send: typeof fetch = async (_url, init) => {
    const range = new Headers(init?.headers).get("range");
    asked.push(range);
    if (!range) return new Response(body, { status: 200 });
    const from = Number(/bytes=(\d+)-/.exec(range)![1]);
    if (from >= body.length) return new Response(null, { status: 416 });
    return new Response(body.subarray(from), { status: 206 });
  };
  return { send, asked };
}

let folder: string;
let file: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "print-agent-"));
  file = path.join(folder, "order-1-abc.pdf");
});
afterEach(() => rm(folder, { recursive: true, force: true }));

describe("downloading a job's file", () => {
  it("saves the file when its hash matches", async () => {
    expect(await downloadChecked("https://x", SHA, file, store().send)).toEqual({ ok: true });
    expect(await readFile(file)).toEqual(PDF);
  });

  it("never keeps a file whose hash does not match", async () => {
    const result = await downloadChecked("https://x", SHA, file, store(Buffer.from("%PDF- something else")).send);
    expect(result).toMatchObject({ ok: false, retry: true });
    await expect(stat(file)).rejects.toThrow();
    await expect(stat(`${file}.part`)).rejects.toThrow();
  });

  it("continues a broken download from where it stopped", async () => {
    await writeFile(`${file}.part`, PDF.subarray(0, 600));
    const { send, asked } = store();
    expect(await downloadChecked("https://x", SHA, file, send)).toEqual({ ok: true });
    expect(asked).toEqual(["bytes=600-"]);
    expect(await readFile(file)).toEqual(PDF);
  });

  it("starts again if the server sends the whole file", async () => {
    await writeFile(`${file}.part`, Buffer.from("old junk"));
    const send: typeof fetch = async () => new Response(PDF, { status: 200 });
    expect(await downloadChecked("https://x", SHA, file, send)).toEqual({ ok: true });
    expect(await readFile(file)).toEqual(PDF);
  });

  it("does not download again a file that is already complete", async () => {
    await writeFile(file, PDF);
    const { send, asked } = store();
    expect(await downloadChecked("https://x", SHA, file, send)).toEqual({ ok: true });
    expect(asked).toEqual([]);
  });

  it("says to try again when there is no internet", async () => {
    const offline: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await downloadChecked("https://x", SHA, file, offline)).toMatchObject({ ok: false, retry: true });
  });

  it("deletes the copy and any partial download", async () => {
    await writeFile(file, PDF);
    await writeFile(`${file}.part`, PDF);
    await deleteCopy(file);
    await expect(stat(file)).rejects.toThrow();
    await expect(stat(`${file}.part`)).rejects.toThrow();
  });
});
