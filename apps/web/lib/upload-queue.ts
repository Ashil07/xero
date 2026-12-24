import {
  ORDER_TOKEN_HEADER,
  type CompleteUploadBody,
  type StartUploadBody,
  type UploadProblem,
  type UploadTicket,
} from "./upload-api";
import { uploadOnce, type UploadJob, type UploadResult } from "./upload-once";
import { checkSize, detectFileType, HEADER_BYTES, WRONG_TYPE, type FileType } from "./upload-rules";

/** paused: the page was reloaded, so the browser needs the file again before it can continue. */
export type UploadState = "queued" | "uploading" | "waiting" | "paused" | "done" | "failed";
export type UploadItem = {
  id: string;
  /** Null after a reload. Names are never saved or sent. */
  name: string | null;
  size: number;
  type: FileType | null;
  state: UploadState;
  sent: number;
  message: string | null;
};
export type UploadSnapshot = { items: UploadItem[]; closedMessage: string | null };

/** Kept in the browser tab, so a reload does not lose an upload. It ends when the tab is closed. */
type SavedFile = { id: string; size: number; type: FileType; ticket: UploadTicket; url: string | null; sent: number; done: boolean };
type SavedOrder = { orderToken: string; files: SavedFile[] };
type SavedStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type Entry = { item: UploadItem; file: File | null; saved: SavedFile | null; stop: AbortController };

type Options = {
  store: () => SavedStore;
  upload: (job: UploadJob) => Promise<UploadResult>;
  /** Waits before another try. Ends early when the internet returns. */
  pause: (tries: number, signal: AbortSignal) => Promise<void>;
};

const EMPTY: UploadSnapshot = { items: [], closedMessage: null };
const UNREADABLE = "Your phone could not open this file. Remove it, then choose it again.";
const API_TIMEOUT_MS = 30_000;
const MAX_SERVER_ERRORS = 5;

class ProblemError extends Error {
  constructor(readonly problem: UploadProblem) {
    super(problem.code);
  }
}
class StoppedError extends Error {}

/** Uploads the chosen files one at a time, and keeps going after the internet drops. */
export class UploadQueue {
  private entries: Entry[] = [];
  private orderToken: string | null = null;
  private closedMessage: string | null = null;
  private running = false;
  private restored = false;
  private snapshot = EMPTY;
  private listeners = new Set<() => void>();
  private readonly options: Options;

  constructor(
    private readonly shop: string,
    options: Partial<Options> = {},
  ) {
    this.options = { store: () => sessionStorage, upload: uploadOnce, pause: pauseUntilOnline, ...options };
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly getSnapshot = () => this.snapshot;
  readonly getServerSnapshot = () => EMPTY;

  /** Shows the uploads from before a reload. */
  restore(): void {
    if (this.restored) return;
    this.restored = true;
    const order = this.readSaved();
    if (!order) return;
    this.orderToken = order.orderToken;
    this.entries = order.files.map((saved) => ({
      item: {
        id: saved.id,
        name: null,
        size: saved.size,
        type: saved.type,
        state: saved.done ? "done" : "paused",
        sent: saved.done ? saved.size : saved.sent,
        message: saved.done ? null : "Choose this file again to continue.",
      },
      file: null,
      saved,
      stop: new AbortController(),
    }));
    this.emit();
  }

  async add(files: File[]): Promise<void> {
    for (const file of files) await this.addOne(file);
    void this.run();
  }

  /** Takes a file off the list. A finished file is already part of the order, so it stays. */
  remove(id: string): void {
    const entry = this.entries.find((e) => e.item.id === id);
    if (!entry || entry.item.state === "done") return;
    entry.stop.abort();
    this.entries = this.entries.filter((e) => e !== entry);
    this.save();
    this.emit();
  }

  /** Leaves this order behind. It was never paid, so it expires by itself. */
  startAgain(): void {
    for (const entry of this.entries) entry.stop.abort();
    this.entries = [];
    this.orderToken = null;
    this.closedMessage = null;
    this.save();
    this.emit();
  }

  private async addOne(file: File): Promise<void> {
    // First, so a huge file is never read.
    const tooBig = checkSize(file.size, []);
    if (tooBig) return this.addFailed(file, null, tooBig);
    let type: FileType | null;
    let id: string;
    try {
      type = detectFileType(new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer()));
      id = await fingerprint(file);
    } catch {
      return this.addFailed(file, null, UNREADABLE);
    }

    const same = this.entries.find((entry) => entry.item.id === id);
    if (same) {
      same.item.name = file.name;
      if (same.item.state === "paused") {
        same.file = file;
        Object.assign(same.item, { state: "queued", message: null });
      }
      return this.emit();
    }

    const others = this.entries.filter((entry) => entry.item.state !== "failed").map((entry) => entry.item.size);
    const problem = checkSize(file.size, others) ?? (type ? null : WRONG_TYPE);
    if (problem) return this.addFailed(file, type, problem);
    this.entries.push({
      item: { id, name: file.name, size: file.size, type, state: "queued", sent: 0, message: null },
      file,
      saved: null,
      stop: new AbortController(),
    });
    this.emit();
  }

  private addFailed(file: File, type: FileType | null, message: string): void {
    this.entries.push({
      item: { id: randomId(), name: file.name, size: file.size, type, state: "failed", sent: 0, message },
      file: null,
      saved: null,
      stop: new AbortController(),
    });
    this.emit();
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (!this.closedMessage) {
        const next = this.entries.find((entry) => entry.item.state === "queued");
        if (!next) break;
        await this.process(next);
      }
    } finally {
      this.running = false;
    }
  }

  private async process(entry: Entry): Promise<void> {
    try {
      this.update(entry, { state: "uploading", message: null });
      await this.send(entry);
      if (entry.saved) entry.saved.done = true;
      this.update(entry, { state: "done", sent: entry.item.size, message: null });
      this.save();
    } catch (error) {
      if (error instanceof StoppedError || entry.stop.signal.aborted) return;
      const problem = error instanceof ProblemError ? error.problem : null;
      if (problem?.code === "closed") {
        this.closedMessage = problem.message;
        this.update(entry, { state: "failed", message: null });
        return;
      }
      entry.saved = null;
      this.save();
      this.update(entry, { state: "failed", message: problem?.message ?? "This file did not upload. Remove it, then choose it again." });
    }
  }

  private async send(entry: Entry): Promise<void> {
    const file = entry.file!;
    const { signal } = entry.stop;
    // The file can have arrived although its last answer was lost. Then sending it again would fail.
    let mayHaveArrived = entry.saved !== null;
    entry.saved ??= await this.start(entry);
    const saved = entry.saved;

    for (let tries = 0; ; tries++) {
      if (mayHaveArrived && (await this.complete(entry, saved))) return;
      this.update(entry, { state: "uploading", message: null });

      const before = saved.sent;
      const result = await this.options.upload({
        file,
        type: saved.type,
        ticket: saved.ticket,
        url: saved.url,
        signal,
        onUrl: (url) => {
          saved.url = url;
          this.save();
        },
        onProgress: (sent) => {
          saved.sent = sent;
          this.update(entry, { sent });
        },
      });
      if (signal.aborted) throw new StoppedError();
      this.save();

      if (result === "arrived") {
        if (await this.complete(entry, saved)) return;
        saved.url = null; // Storage does not have it, so continuing would not help.
      } else if (result === "refused") {
        if (await this.complete(entry, saved)) return;
        throw new Error("upload refused");
      }
      mayHaveArrived = saved.sent >= entry.item.size;
      if (saved.sent > before) tries = 0;

      await this.wait(entry, tries);
      await file.slice(0, 1).arrayBuffer().catch(() => {
        throw new ProblemError({ code: "refused", message: UNREADABLE });
      });
    }
  }

  private async start(entry: Entry): Promise<SavedFile> {
    const { id, size, type } = entry.item;
    const body: StartUploadBody = { shop: this.shop, size, type: type! };
    let ticket: UploadTicket;
    try {
      ticket = await this.call<UploadTicket>(entry, "/api/uploads", body);
    } catch (error) {
      // An old order with nothing in it can be replaced without asking.
      const isClosed = error instanceof ProblemError && error.problem.code === "closed";
      if (!isClosed || this.entries.some((e) => e.item.state === "done")) throw error;
      this.orderToken = null;
      ticket = await this.call<UploadTicket>(entry, "/api/uploads", body);
    }
    if (entry.stop.signal.aborted) throw new StoppedError();
    this.orderToken = ticket.orderToken;
    entry.saved = { id, size, type: type!, ticket, url: null, sent: 0, done: false };
    this.save();
    return entry.saved;
  }

  /** Asks the server to check the file and add it to the order. False means it has not fully arrived. */
  private async complete(entry: Entry, saved: SavedFile): Promise<boolean> {
    const body: CompleteUploadBody = { path: saved.ticket.path };
    try {
      await this.call(entry, "/api/uploads/complete", body);
      return true;
    } catch (error) {
      if (error instanceof ProblemError && error.problem.code === "missing") return false;
      throw error;
    }
  }

  /** Calls our server. Keeps trying without internet, but gives up if the server itself keeps failing. */
  private async call<T>(entry: Entry, url: string, body: object): Promise<T> {
    let serverErrors = 0;
    for (let tries = 0; ; tries++) {
      const response = await this.fetchOnce(entry.stop.signal, url, body);
      if (entry.stop.signal.aborted) throw new StoppedError();
      if (response?.ok) return response.data as T;
      const problem = response?.data as UploadProblem | null;
      if (response && response.status < 500 && problem?.code) throw new ProblemError(problem);
      if (response && ++serverErrors >= MAX_SERVER_ERRORS) throw new Error("server keeps failing");
      await this.wait(entry, tries);
    }
  }

  private async fetchOnce(signal: AbortSignal, url: string, body: object) {
    const timeout = new AbortController();
    const abort = () => timeout.abort();
    const timer = setTimeout(abort, API_TIMEOUT_MS);
    signal.addEventListener("abort", abort);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(this.orderToken ? { [ORDER_TOKEN_HEADER]: this.orderToken } : {}) },
        body: JSON.stringify(body),
        signal: timeout.signal,
      });
      const data: unknown = await response.json();
      return { ok: response.ok, status: response.status, data };
    } catch {
      return null; // No internet, or the answer was cut off.
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
  }

  private async wait(entry: Entry, tries: number): Promise<void> {
    this.update(entry, { state: "waiting", message: null });
    await this.options.pause(tries, entry.stop.signal);
    if (entry.stop.signal.aborted) throw new StoppedError();
  }

  private update(entry: Entry, changes: Partial<UploadItem>): void {
    Object.assign(entry.item, changes);
    this.emit();
  }

  private emit(): void {
    this.snapshot = { items: this.entries.map((entry) => ({ ...entry.item })), closedMessage: this.closedMessage };
    for (const listener of this.listeners) listener();
  }

  private get storeKey(): string {
    return `upload:${this.shop}`;
  }

  private save(): void {
    try {
      const store = this.options.store();
      if (!this.orderToken) return store.removeItem(this.storeKey);
      const files = this.entries.flatMap((entry) => (entry.saved ? [entry.saved] : []));
      store.setItem(this.storeKey, JSON.stringify({ orderToken: this.orderToken, files } satisfies SavedOrder));
    } catch {
      // Some private windows have no storage. Uploads still work, but do not survive a reload.
    }
  }

  private readSaved(): SavedOrder | null {
    try {
      return JSON.parse(this.options.store().getItem(this.storeKey) ?? "null") as SavedOrder | null;
    } catch {
      return null;
    }
  }
}

/** Recognises the same file after a reload. Uses all of its content, so two files are never mixed up. */
async function fingerprint(file: File): Promise<string> {
  // Only secure pages (https or localhost) can do this. Elsewhere a reload starts the upload again.
  if (!globalThis.crypto?.subtle) return randomId();
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomId(): string {
  return `${Date.now()}-${Math.random()}`;
}

function pauseUntilOnline(tries: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, Math.min(1000 * 2 ** tries, 5000));
    window.addEventListener("online", done);
    signal.addEventListener("abort", done);
  });
}
