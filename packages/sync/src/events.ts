const REOPEN_FIRST = 5000;
const REOPEN_LAST = 5 * 60 * 1000;

export interface EventsOptions {
  /** Defaults to `/events`. */
  url?: string;
  /** The stream opened, ended or closed: a sync catches up or shows why. */
  onSync: () => void;
  /** A space has cells up to `seq`. */
  onSeq: (space: string, seq: number) => void;
  EventSource?: typeof EventSource;
}

/**
 * The server's event stream (docs/sync.md §4). When the server ends it or it closes, it opens
 * again after 5 s, doubling to 5 min.
 */
export class ServerEvents {
  private source: EventSource | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private delay = REOPEN_FIRST;

  constructor(private options: EventsOptions) {}

  get open() {
    return this.source !== null || this.timer !== undefined;
  }

  connect() {
    if (this.open) return;
    const Source = this.options.EventSource ?? EventSource;
    const source = new Source(this.options.url ?? "/events");
    this.source = source;
    source.onopen = () => {
      this.delay = REOPEN_FIRST;
      this.options.onSync();
    };
    source.onmessage = ({ data }) => {
      const { space, seq } = JSON.parse(data) as { space: string; seq: number };
      this.options.onSeq(space, seq);
    };
    // Access changed or the token was revoked
    source.addEventListener("end", () => {
      this.close();
      this.options.onSync();
      this.connect();
    });
    source.onerror = () => {
      // Otherwise the browser reconnects by itself
      if (source.readyState !== Source.CLOSED) return;
      this.close();
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.connect();
      }, this.delay);
      this.delay = Math.min(this.delay * 2, REOPEN_LAST);
      this.options.onSync();
    };
  }

  close() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.source?.close();
    this.source = null;
  }
}
