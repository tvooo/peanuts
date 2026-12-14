import { type Client, httpPost, IdbStorage, syncTransport, Tabs, webLock } from "@peanuts/sync";
import { openSession, type Session } from "@/models/session";
import { DeviceSync, type EnrollLink } from "./sync";

const NAME = "peanuts";

/** Cells decrypted or written since the snapshot, from which saving a new one pays off */
const MANY = 5000;

/** This device's ledgers, kept in IndexedDB, shared with other tabs and synced */
export interface Device extends Session {
  sync: DeviceSync;
  close(): void;
}

/**
 * `onClosed` is called when another tab needs a newer database, or the browser closed it. `link`
 * is an enrollment link the page opened with.
 */
export async function openDevice(onClosed: () => void, link?: EnrollLink): Promise<Device> {
  const storage = await IdbStorage.open(NAME, onClosed);
  const tabs = new Tabs(NAME);
  const post = httpPost();
  let sync: DeviceSync | undefined;
  try {
    const session = await openSession(storage, {
      lock: webLock(NAME),
      onChange: tabs.changed,
      transport: syncTransport(post),
      registerSpace: (id) => post("/spaces", { id }),
      onEdit: () => sync?.edited(),
      confirmDiscard: (spaces) => sync?.ask(spaces) ?? Promise.resolve(false),
    });
    tabs.attach(session.client);
    // Generating at launch (docs/sync.md §9.5)
    await session.client.generate();
    await saveSnapshotIfMany(session.client);
    const synced = new DeviceSync(session, {
      name: NAME,
      post,
      link,
      onSynced: () => void saveSnapshotIfMany(session.client),
    });
    sync = synced;
    return {
      ...session,
      sync: synced,
      close() {
        synced.stop();
        tabs.close();
        storage.close();
      },
    };
  } catch (error) {
    tabs.close();
    storage.close();
    throw error;
  }
}

/** Saves the snapshot after a load, import or sync that decrypted many cells (docs/sync.md §7.1) */
export async function saveSnapshotIfMany(client: Client) {
  if (client.unsaved >= MANY) await client.saveSnapshot();
}

/** Saves the snapshot when the tab is hidden, as the next launch starts from it */
export function saveSnapshotWhenHidden(client: Client): () => void {
  const onChange = () => {
    if (document.visibilityState === "hidden" && client.unsaved) void client.saveSnapshot();
  };
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** The ledger this tab shows; a new tab starts with the one opened last anywhere */
export const lastLedger = {
  get: () => sessionStorage.getItem("peanuts:ledger") ?? localStorage.getItem("peanuts:ledger"),
  set(space: string) {
    sessionStorage.setItem("peanuts:ledger", space);
    localStorage.setItem("peanuts:ledger", space);
  },
};

/** Saves text as a file in the browser's downloads */
export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
