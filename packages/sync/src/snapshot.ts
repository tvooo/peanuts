import type { Dump } from "./replica";
import type { StoredSnapshot } from "./storage";
import { fromUtf8, utf8 } from "./text";

/** Raised when what a snapshot holds changes meaning; older snapshots are then ignored. */
const FORMAT = 1;

const params = (version: number, iv: Uint8Array<ArrayBuffer>): AesGcmParams => ({
  name: "AES-GCM",
  iv,
  additionalData: utf8(`peanuts/snapshot|${version}`),
});

/** Encrypts the cells a device has applied up to `version` with its device key (docs/sync.md §7.1). */
export async function sealSnapshot(
  key: CryptoKey,
  version: number,
  cells: Dump
): Promise<StoredSnapshot> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const text = JSON.stringify({ format: FORMAT, cells });
  const data = await crypto.subtle.encrypt(params(version, iv), key, utf8(text));
  return { version, iv, data: new Uint8Array(data) };
}

/** A snapshot's cells; undefined if it doesn't decrypt or has another format. */
export async function openSnapshot(
  key: CryptoKey,
  snapshot: StoredSnapshot
): Promise<Dump | undefined> {
  try {
    const iv = new Uint8Array(snapshot.iv);
    const text = await crypto.subtle.decrypt(
      params(snapshot.version, iv),
      key,
      new Uint8Array(snapshot.data)
    );
    const parsed = JSON.parse(fromUtf8(new Uint8Array(text)));
    return parsed?.format === FORMAT ? parsed.cells : undefined;
  } catch {
    return undefined;
  }
}
