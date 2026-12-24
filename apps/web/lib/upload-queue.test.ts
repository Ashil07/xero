import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { UploadJob, UploadResult } from "./upload-once";
import { UploadQueue } from "./upload-queue";

// The server and storage are faked here. e2e/upload.spec.ts tests the real ones.

const photo = (text = "one") => new File([new Uint8Array([0xff, 0xd8, 0xff]), text], "private-photo.jpg", { lastModified: 1 });
const pdf = (text = "one") => new File([`%PDF-1.7 ${text}`], "private-name.pdf", { lastModified: 1 });
const ticket = { orderToken: "token", path: "order/file", signature: "signature", endpoint: "http://storage" };
const json = (status: number, body: unknown) => Response.json(body, { status });

let calls: { method: string; url: string; token: string | undefined; body: string }[];
let respond: (url: string, call: number) => Response | Promise<Response>;
let saved: Map<string, string>;

beforeEach(() => {
  calls = [];
  saved = new Map();
  respond = (url) => (url.endsWith("/complete") ? json(200, { ok: true }) : json(201, ticket));
  vi.stubGlobal("fetch", async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    calls.push({ method: init.method, url, token: init.headers["x-order-token"], body: init.body });
    return respond(url, calls.length);
  });
});
afterEach(() => vi.unstubAllGlobals());

function makeQueue(upload: (job: UploadJob, attempt: number) => UploadResult, shrunk?: () => string) {
  const jobs: UploadJob[] = [];
  let paused = false;
  const queue = new UploadQueue("sample-shop", {
    store: () => ({
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => void saved.set(key, value),
      removeItem: (key) => void saved.delete(key),
    }),
    shrink: async (file, type) => ({ blob: shrunk && type !== "application/pdf" ? new Blob([shrunk()]) : file, type }),
    upload: async (job) => {
      jobs.push(job);
      return upload(job, jobs.length);
    },
    pause: () => (paused ? new Promise(() => {}) : Promise.resolve()),
  });
  return { queue, jobs, stayPaused: () => void (paused = true) };
}
const states = (queue: UploadQueue) => queue.getSnapshot().items.map((item) => item.state);
const settled = (queue: UploadQueue) =>
  vi.waitFor(() => expect(states(queue).every((state) => ["done", "failed", "paused"].includes(state))).toBe(true));

test("continues at the same place after the internet drops", async () => {
  const { queue, jobs } = makeQueue((job, attempt) => {
    if (attempt > 1) return "arrived";
    job.onUrl("http://storage/started");
    job.onProgress(4);
    return "interrupted";
  });
  await queue.add([pdf()]);
  await settled(queue);
  expect(states(queue)).toEqual(["done"]);
  expect(jobs.map((job) => job.url)).toEqual([null, "http://storage/started"]);
});

test("a lost answer from our server is asked for again, without a second upload", async () => {
  respond = (url, call) => {
    if (!url.endsWith("/complete")) return json(201, ticket);
    return call === 2 ? Promise.reject(new Error("no internet")) : json(200, { ok: true });
  };
  const { queue, jobs } = makeQueue(() => "arrived");
  await queue.add([pdf()]);
  await settled(queue);
  expect(states(queue)).toEqual(["done"]);
  expect(jobs).toHaveLength(1);
});

test("a file that arrived just as the internet dropped is not sent again", async () => {
  const { queue, jobs } = makeQueue((job) => {
    job.onProgress(job.blob.size);
    return "interrupted";
  });
  await queue.add([pdf()]);
  await settled(queue);
  expect(states(queue)).toEqual(["done"]);
  expect(jobs).toHaveLength(1);
});

test("after a reload, the same file continues and a different file does not", async () => {
  const before = makeQueue((job) => {
    job.onUrl("http://storage/started");
    job.onProgress(4);
    return "interrupted";
  });
  before.stayPaused(); // As if the page was closed while it waited for internet.
  await before.queue.add([pdf("one")]);
  await vi.waitFor(() => expect(states(before.queue)).toEqual(["waiting"]));

  // The server has a file only after its upload arrived.
  const arrived = new Set<string>();
  respond = (url) => {
    if (!url.endsWith("/complete")) return json(201, { ...ticket, path: "order/other" });
    const { path } = JSON.parse(calls.at(-1)!.body);
    return arrived.has(path) ? json(200, { ok: true }) : json(404, { code: "missing", message: "" });
  };
  const { queue, jobs } = makeQueue((job) => {
    arrived.add(job.ticket.path);
    return "arrived";
  });
  queue.restore();
  expect(queue.getSnapshot().items).toMatchObject([{ name: null, state: "paused", sent: 4 }]);
  await queue.add([pdf("two")]);
  await settled(queue);
  expect(states(queue)).toEqual(["paused", "done"]);
  await queue.add([pdf("one")]);
  await settled(queue);
  expect(states(queue)).toEqual(["done", "done"]);
  expect(jobs.map((job) => [job.ticket.path, job.url])).toEqual([
    ["order/other", null],
    ["order/file", "http://storage/started"],
  ]);
});

test("the file's name is never sent or saved", async () => {
  const { queue } = makeQueue(() => "arrived");
  await queue.add([pdf()]);
  await settled(queue);
  expect(JSON.stringify([calls, [...saved]])).not.toContain("private-name");
});

test("the second file joins the same order", async () => {
  const { queue } = makeQueue(() => "arrived");
  await queue.add([pdf("one"), pdf("two")]);
  await settled(queue);
  const starts = calls.filter((call) => call.url === "/api/uploads");
  expect(starts.map((call) => call.token)).toEqual([undefined, "token"]);
});

test("the same file is not added twice", async () => {
  const { queue, jobs } = makeQueue(() => "arrived");
  await queue.add([pdf(), pdf()]);
  await settled(queue);
  expect(jobs).toHaveLength(1);
});

test("a file the server refuses shows the reason, and the next file still uploads", async () => {
  respond = (url, call) =>
    !url.endsWith("/complete") ? json(201, ticket) : call === 2 ? json(422, { code: "refused", message: "Too large." }) : json(200, { ok: true });
  const { queue } = makeQueue(() => "arrived");
  await queue.add([pdf("one"), pdf("two")]);
  await settled(queue);
  expect(queue.getSnapshot().items).toMatchObject([{ state: "failed", message: "Too large." }, { state: "done" }]);
});

test("a wrong type is refused before anything is sent", async () => {
  const { queue } = makeQueue(() => "arrived");
  await queue.add([new File(["PK word file"], "letter.pdf")]);
  expect(states(queue)).toEqual(["failed"]);
  expect(calls).toEqual([]);
});

test("a timed out order with files asks the customer to start again", async () => {
  const { queue } = makeQueue(() => "arrived");
  await queue.add([pdf("one")]);
  await settled(queue);
  respond = () => json(410, { code: "closed", message: "This order has timed out." });
  await queue.add([pdf("two")]);
  await vi.waitFor(() => expect(queue.getSnapshot().closedMessage).toBe("This order has timed out."));
  queue.startAgain();
  expect(queue.getSnapshot()).toEqual({ items: [], closedMessage: null, uploaded: null });
  expect(saved.size).toBe(0);
});

test("a server that keeps failing ends in a message, not in endless waiting", async () => {
  respond = () => json(500, { code: "server", message: "Something went wrong. Try again." });
  const { queue } = makeQueue(() => "arrived");
  await queue.add([pdf()]);
  await settled(queue);
  expect(states(queue)).toEqual(["failed"]);
  expect(calls).toHaveLength(5);
});

test("removing a file stops its upload, and the server deletes what it has", async () => {
  const { queue, jobs } = makeQueue((job) => {
    queue.remove(queue.getSnapshot().items[0]!.id);
    return job.signal.aborted ? "interrupted" : "arrived";
  });
  await queue.add([pdf()]);
  await vi.waitFor(() => expect(calls.map((call) => call.method)).toEqual(["POST", "DELETE"]));
  expect(jobs).toHaveLength(1);
  expect(queue.getSnapshot().items).toEqual([]);
});

test("a removed file is deleted before the next one starts, so it does not use up the limit", async () => {
  const { queue } = makeQueue(() => "arrived");
  await queue.add([pdf("wrong")]);
  await settled(queue);
  calls = [];
  queue.remove(queue.getSnapshot().items[0]!.id);
  await queue.add([pdf("right")]);
  await settled(queue);
  expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
    "DELETE /api/uploads",
    "POST /api/uploads",
    "POST /api/uploads/complete",
  ]);
  expect(calls[0]!.body).toBe(JSON.stringify({ path: ticket.path }));
});

test("a file that cannot be printed is taken off the order and says why", async () => {
  const { queue } = makeQueue(() => "arrived");
  await queue.add([pdf()]);
  await settled(queue);
  queue.reject(queue.getSnapshot().items[0]!.id, "This PDF is locked.");
  await vi.waitFor(() => expect(calls.at(-1)!.method).toBe("DELETE"));
  expect(queue.getSnapshot().items).toMatchObject([{ state: "failed", message: "This PDF is locked.", file: null }]);
});

test("photos are sent smaller, and only the smaller size counts", async () => {
  const { queue, jobs } = makeQueue(() => "arrived", () => "tiny");
  await queue.add([photo()]);
  await settled(queue);
  expect(jobs[0]!.blob.size).toBe(4);
  expect(JSON.parse(calls[0]!.body)).toEqual({ shop: "sample-shop", size: 4, type: "image/jpeg" });
  expect(queue.getSnapshot().items[0]!.size).toBe(4);
});

test("after a reload, a photo continues only if it shrinks to exactly the same file", async () => {
  for (const [second, urls] of [["same", ["http://storage/started"]], ["else", [null]]] as const) {
    saved.clear();
    const before = makeQueue((job) => {
      job.onUrl("http://storage/started");
      job.onProgress(2);
      return "interrupted";
    }, () => "same");
    before.stayPaused();
    await before.queue.add([photo()]);
    await vi.waitFor(() => expect(states(before.queue)).toEqual(["waiting"]));

    let sent = false;
    respond = (url) => (!url.endsWith("/complete") ? json(201, ticket) : sent ? json(200, {}) : json(404, { code: "missing", message: "" }));
    const { queue, jobs } = makeQueue(() => {
      sent = true;
      return "arrived";
    }, () => second);
    queue.restore();
    await queue.add([photo()]);
    await settled(queue);
    expect(states(queue)).toEqual(["done"]);
    expect(jobs.map((job) => job.url)).toEqual(urls);
  }
});

test("page sizes survive a reload, and choosing the file again brings back only the preview", async () => {
  const before = makeQueue(() => "arrived");
  await before.queue.add([pdf()]);
  await settled(before.queue);
  before.queue.setPages(before.queue.getSnapshot().items[0]!.id, [{ width: 1, height: 2 }]);

  const { queue, jobs } = makeQueue(() => "arrived");
  queue.restore();
  expect(queue.getSnapshot().items).toMatchObject([{ state: "done", file: null, pages: [{ width: 1, height: 2 }] }]);
  await queue.add([pdf()]);
  expect(queue.getSnapshot().items).toMatchObject([{ state: "done", file: { name: "private-name.pdf" } }]);
  expect(jobs).toEqual([]);
});

test("the order is ready for a price only when every file has uploaded", async () => {
  const { queue } = makeQueue(() => "arrived");
  expect(queue.getSnapshot().uploaded).toBeNull();
  await queue.add([pdf(), new File(["not a pdf"], "wrong.txt")]);
  expect(queue.getSnapshot().uploaded).toBeNull();
  await settled(queue);
  expect(queue.getSnapshot().uploaded).toEqual([ticket.path]); // A refused file is not part of the order.
});

test("a question about the order carries its token, and tells what went wrong", async () => {
  const { queue } = makeQueue(() => "arrived");
  await queue.add([pdf()]);
  await settled(queue);
  const ask = (stop = new AbortController()) => queue.ask("/api/orders/price", {}, stop.signal);
  respond = () => json(200, { totalPaise: 200 });
  expect(await ask()).toEqual({ ok: true, value: { totalPaise: 200 } });
  expect(calls.at(-1)!.token).toBe("token");
  respond = () => json(422, { code: "refused", message: "Choose one side." });
  expect(await ask()).toEqual({ ok: false, error: "Choose one side." });
  respond = () => json(500, { code: "server", message: "" });
  expect(await ask()).toEqual({ ok: false, error: "Something went wrong. Try again." });
  const stop = new AbortController();
  stop.abort();
  expect(await ask(stop)).toBeNull();
  respond = () => json(410, { code: "closed", message: "This order has timed out." });
  await ask();
  expect(queue.getSnapshot().closedMessage).toBe("This order has timed out.");
});
