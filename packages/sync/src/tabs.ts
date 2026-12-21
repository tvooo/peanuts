import type { Client, StorageChange } from "./client";

/** Runs functions one at a time across tabs, holding a Web Lock. */
export const webLock =
  (name: string) =>
  <T>(fn: () => Promise<T>): Promise<T> =>
    navigator.locks.request(name, fn) as Promise<T>;

/** Tells other tabs what changed in storage, and applies what they tell. */
export class Tabs {
  private channel: BroadcastChannel;
  private client: Client | null = null;
  private inbox: StorageChange[] = [];

  constructor(name: string) {
    this.channel = new BroadcastChannel(name);
    this.channel.onmessage = ({ data }: MessageEvent<StorageChange>) => {
      if (this.client) void this.client.apply(data);
      else this.inbox.push(data);
    };
  }

  /** For `ClientOptions.onChange`. */
  changed = (change: StorageChange) => this.channel.postMessage(change);

  /** Applies changes to a loaded client, those received while it loaded first. */
  attach(client: Client) {
    this.client = client;
    for (const change of this.inbox.splice(0)) void client.apply(change);
  }

  close() {
    this.channel.close();
  }
}
