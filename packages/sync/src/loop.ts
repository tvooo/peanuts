import type { SyncResult } from "./client";

export type Phase = "idle" | "syncing" | "offline" | "unpaired" | "stopped";

export interface LoopState {
  phase: Phase;
  /** Error code when `stopped`. */
  error?: string;
}

export interface LoopOptions {
  sync: () => Promise<SyncResult>;
  onState: (state: LoopState) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

const FIRST_RETRY = 1000;
const LAST_RETRY = 5 * 60 * 1000;

/**
 * Runs syncs one at a time, again if asked for meanwhile, and retries what's worth retrying
 * after 1 s, doubling to 5 min (docs/sync.md §4).
 */
export class SyncLoop {
  state: LoopState = { phase: "idle" };
  private running: Promise<void> | null = null;
  private again = false;
  private delay = FIRST_RETRY;
  private timer: unknown = null;

  constructor(private options: LoopOptions) {}

  /** Syncs now, or once more after the sync under way. Resolves when idle. */
  request(): Promise<void> {
    this.stopTimer();
    this.again = true;
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** As `request`, starting over with short delays: the network or the user is back. */
  fresh() {
    this.delay = FIRST_RETRY;
    return this.request();
  }

  stop() {
    this.stopTimer();
  }

  private async run() {
    while (this.again) {
      this.again = false;
      this.set({ phase: "syncing" });
      const state = await this.attempt();
      this.set(state);
      if (state.phase !== "idle") {
        // Asked for during the attempt, such as by pairing: the cause may be gone
        if (this.again) continue;
        if (state.phase === "offline") this.retryLater();
        return;
      }
      this.delay = FIRST_RETRY;
    }
  }

  private async attempt(): Promise<LoopState> {
    let result: SyncResult;
    try {
      result = await this.options.sync();
    } catch (e) {
      console.error(e);
      return { phase: "stopped", error: String(e) };
    }
    if (result.ok) return { phase: "idle" };
    if (result.retry) return { phase: "offline", error: result.error };
    if (result.error === "unauthorized") return { phase: "unpaired" };
    return { phase: "stopped", error: result.error };
  }

  private retryLater() {
    const set = this.options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.timer = set(() => void this.request(), this.delay);
    this.delay = Math.min(this.delay * 2, LAST_RETRY);
  }

  private stopTimer() {
    if (this.timer === null) return;
    (this.options.clearTimer ?? ((t) => clearTimeout(t as number)))(this.timer);
    this.timer = null;
  }

  private set(state: LoopState) {
    this.state = state;
    this.options.onState(state);
  }
}
