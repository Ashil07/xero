import { FileProblem } from "./file-problem";
import type { OpenedFile } from "./pdf-preview";
import type { UploadItem, UploadQueue } from "./upload-queue";

export type OpenedSnapshot = {
  files: ReadonlyMap<string, OpenedFile>;
  /** The preview did not load, for example because the internet is down. */
  failed: boolean;
};

type Opening = { file: File; result: OpenedFile | null };
const EMPTY: OpenedSnapshot = { files: new Map(), failed: false };

/** Opens each chosen file on the phone. Tells the queue its page sizes, or why it cannot be printed. */
export class OpenedFiles {
  private known = new Map<string, Opening>();
  private snapshot = EMPTY;
  private listeners = new Set<() => void>();

  constructor(private readonly queue: UploadQueue) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly getSnapshot = () => this.snapshot;
  readonly getServerSnapshot = () => EMPTY;

  /** Follows the queue until the returned function is called. */
  follow(): () => void {
    const stop = this.queue.subscribe(this.check);
    window.addEventListener("online", this.retry);
    this.check();
    return () => {
      stop();
      window.removeEventListener("online", this.retry);
    };
  }

  readonly retry = () => {
    if (!this.snapshot.failed) return;
    this.publish(false);
    this.check();
  };

  private readonly check = () => {
    const { items } = this.queue.getSnapshot();
    for (const [id, opening] of this.known) {
      if (items.some((item) => item.id === id && item.file)) continue;
      this.known.delete(id);
      opening.result?.close();
      if (opening.result) this.publish();
    }
    if (this.snapshot.failed) return;
    for (const item of items) if (item.file && !this.known.has(item.id)) void this.open(item, item.file);
  };

  private async open({ id, type }: UploadItem, file: File): Promise<void> {
    const opening: Opening = { file, result: null };
    this.known.set(id, opening);
    const isCurrent = () => this.known.get(id) === opening;
    try {
      const { openFile } = await import("./pdf-preview");
      try {
        const result = await openFile(file, type!);
        if (!isCurrent()) return result.close();
        opening.result = result;
        this.publish();
        this.queue.setPages(id, result.pages);
      } catch (error) {
        if (!(error instanceof FileProblem)) throw error;
        if (isCurrent()) this.queue.reject(id, error.message);
      }
    } catch {
      if (!isCurrent()) return;
      this.known.delete(id);
      this.publish(true);
    }
  }

  private publish(failed = this.snapshot.failed): void {
    const files = new Map([...this.known].flatMap(([id, { result }]) => (result ? [[id, result] as const] : [])));
    this.snapshot = { files, failed };
    for (const listener of this.listeners) listener();
  }
}
