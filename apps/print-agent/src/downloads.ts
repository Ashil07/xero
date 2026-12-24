// Downloads a job's print-ready PDF and checks it, so only complete, correct files are printed.
// A broken download continues from where it stopped, which matters on slow shop internet.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, rename, rm, stat } from "node:fs/promises";

export type Downloaded = { ok: true } | { ok: false; error: string; retry: boolean };

/** Saves the file at `file` only if its hash matches. A partial download is kept as `file.part` and continued next time. */
export async function downloadChecked(url: string, sha256: string, file: string, send: typeof fetch = fetch): Promise<Downloaded> {
  if ((await hashOf(file)) === sha256) return { ok: true };
  const part = `${file}.part`;
  const have = (await stat(part).catch(() => null))?.size ?? 0;

  let response: Response;
  try {
    response = await send(url, { headers: have > 0 ? { range: `bytes=${have}-` } : {}, signal: AbortSignal.timeout(10 * 60_000) });
  } catch {
    return { ok: false, error: "The download stopped. It will continue when the internet is back.", retry: true };
  }
  if (response.status === 416) {
    // The part on the PC is already whole, or wrong. Start again.
    await rm(part, { force: true });
    return { ok: false, error: "The download had to start again.", retry: true };
  }
  if (!response.ok || !response.body) {
    return { ok: false, error: "The file could not be downloaded.", retry: response.status >= 500 || response.status === 429 };
  }

  // 206 means the server sent the rest. 200 means it sent the whole file, so start the part again.
  const handle = await open(part, response.status === 206 ? "a" : "w");
  try {
    for await (const chunk of response.body) await handle.write(chunk as Uint8Array);
  } catch {
    return { ok: false, error: "The download stopped. It will continue when the internet is back.", retry: true };
  } finally {
    await handle.close();
  }

  if ((await hashOf(part)) !== sha256) {
    await rm(part, { force: true });
    return { ok: false, error: "The downloaded file did not match the order, so it was not printed.", retry: true };
  }
  await rename(part, file);
  return { ok: true };
}

export async function hashOf(file: string): Promise<string | null> {
  try {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
    return hash.digest("hex");
  } catch {
    return null;
  }
}

/** Deletes the PC's copy of a file, and any partial download. */
export async function deleteCopy(file: string): Promise<void> {
  await rm(file, { force: true });
  await rm(`${file}.part`, { force: true });
}
