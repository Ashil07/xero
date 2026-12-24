// Tells the website every minute that the PC and the print program are working.
// The shop counts as offline 3 minutes after the last one.

/** The answer to one sign of life. "removed": the owner removed this PC, so stop. */
export type Pulse = "ok" | "no-internet" | "removed";

export type LifeStatus =
  | { state: "starting" }
  | { state: "online"; lastSentAt: Date }
  | { state: "no-internet"; lastSentAt: Date | null }
  | { state: "removed" };

export const EVERY_MS = 60_000;
/** Tries again sooner after a failure, so the shop is back online soon after the internet returns. */
export const RETRY_MS = 15_000;

type Timers = { set: (run: () => void, ms: number) => unknown; clear: (timer: unknown) => void; now: () => Date };
const realTimers: Timers = { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as NodeJS.Timeout), now: () => new Date() };

/** Starts sending at once. Returns a function that stops it. */
export function startSignOfLife(send: () => Promise<Pulse>, onChange: (status: LifeStatus) => void, timers: Timers = realTimers): () => void {
  let stopped = false;
  let timer: unknown;
  let lastSentAt: Date | null = null;
  onChange({ state: "starting" });

  const beat = async () => {
    let pulse: Pulse;
    try {
      pulse = await send();
    } catch {
      pulse = "no-internet";
    }
    if (stopped) return;
    if (pulse === "removed") {
      stopped = true;
      return onChange({ state: "removed" });
    }
    if (pulse === "ok") lastSentAt = timers.now();
    onChange(pulse === "ok" ? { state: "online", lastSentAt: lastSentAt! } : { state: "no-internet", lastSentAt });
    timer = timers.set(beat, pulse === "ok" ? EVERY_MS : RETRY_MS);
  };
  void beat();

  return () => {
    stopped = true;
    timers.clear(timer);
  };
}

/**
 * Turns the database's answer into a pulse.
 * P0002 means the database does not know this PC any more: the owner removed it.
 * Anything else, such as no internet or a slow server, is treated as a passing problem.
 */
export function pulseFrom(error: { code?: string } | null): Pulse {
  if (!error) return "ok";
  if (error.code === "P0002") return "removed";
  return "no-internet";
}
