import { FIRST_DRAFT, type SettingsDraft } from "./settings-draft";

/** Holds the settings form, and keeps it in the browser tab so that a reload does not lose it. */
export class DraftStore {
  private draft = FIRST_DRAFT;
  private listeners = new Set<() => void>();

  constructor(private readonly shop: string) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly getSnapshot = () => this.draft;
  readonly getServerSnapshot = () => FIRST_DRAFT;

  restore(): void {
    try {
      const saved = JSON.parse(sessionStorage.getItem(this.key) ?? "{}") as Partial<SettingsDraft>;
      this.set({ ...FIRST_DRAFT, ...saved });
    } catch {
      // Nothing usable was saved.
    }
  }

  change(changes: Partial<SettingsDraft>): void {
    this.set({ ...this.draft, ...changes });
    try {
      sessionStorage.setItem(this.key, JSON.stringify(this.draft));
    } catch {
      // Some private windows have no storage. The form still works.
    }
  }

  /** The next order starts with the usual settings, so nobody pays for old ones by accident. */
  reset(): void {
    this.change(FIRST_DRAFT);
  }

  private set(draft: SettingsDraft): void {
    this.draft = draft;
    for (const listener of this.listeners) listener();
  }

  private get key(): string {
    return `settings:${this.shop}`;
  }
}
