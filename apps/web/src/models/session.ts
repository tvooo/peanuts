import {
  Client,
  type ClientOptions,
  type Identity,
  LedgerKeys,
  type Meta,
  newIdentity,
  newLedgerKey,
  newSpace,
  type Replica,
  type Storage,
  type StoredIdentity,
  storeIdentity,
  type Transport,
  unlockIdentity,
  type Write,
} from "@peanuts/sync";
import { INFLOW_ID } from "./Budget";
import { type Fields, text, toPlainDate } from "./fields";
import { personalSpace, settleIdentity } from "./identity";
import { ledgerFileRecords } from "./ledgerFile";
import { generateOccurrences } from "./repeats";

/** A client with this device's identity and the ledger keys it holds */
export interface Session {
  client: Client;
  keys: LedgerKeys;
  me: Identity;
  storage: Storage;
}

/**
 * This device's identity, made and kept with the device key on first launch, so that local
 * ledgers work unpaired (docs/sync.md §8.2).
 */
export async function deviceIdentity(storage: Storage, now = Date.now()): Promise<Identity> {
  const deviceKey = await storage.deviceKey();
  const unlock = async (stored: StoredIdentity) => {
    const identity = await unlockIdentity(deviceKey, stored);
    if (!identity) throw new Error("This device's identity doesn't decrypt");
    return identity;
  };
  const stored = await readIdentity(storage);
  if (stored) return unlock(stored);
  const identity = newIdentity();
  const made = await storeIdentity(deviceKey, identity, now);
  // Another tab may have stored one meanwhile: the first stays
  const kept = await storage.transaction(async (tx) => {
    const meta = await tx.meta();
    if (meta.identity) return meta.identity;
    await tx.setMeta({ ...meta, identity: made });
    return made;
  });
  return kept === made ? identity : unlock(kept);
}

const readIdentity = (storage: Storage) =>
  storage.transaction(async (tx) => (await tx.meta()).identity);

const unpaired: Transport = async () => {
  throw new Error("This device isn't paired");
};

/** Loads what this device holds */
export async function openSession(
  storage: Storage,
  options: Partial<
    Pick<
      ClientOptions,
      "transport" | "lock" | "onChange" | "now" | "registerSpace" | "onEdit" | "confirmDiscard"
    >
  > & {
    today?: () => string;
  } = {}
): Promise<Session> {
  const { today = () => toPlainDate(new Date()), ...clientOptions } = options;
  const me = await deviceIdentity(storage);
  const keys = new LedgerKeys(me);
  const now = options.now ?? Date.now;
  const client = new Client({
    ...clientOptions,
    storage,
    keys,
    transport: options.transport ?? unpaired,
    generate: (replica) => generateOccurrences(replica, today()),
    afterSync: async () => {
      notePersonal(session, await client.meta());
      return settleIdentity(session, now());
    },
  });
  const session: Session = { client, keys, me, storage };
  keys.watch(client.replica);
  keys.setPersonal(personalSpace(await client.meta()));
  await client.load();
  return session;
}

/** Gives the key ring the personal space, once a sync listed it */
export function notePersonal(session: Session, meta: Meta) {
  if (session.keys.setPersonal(personalSpace(meta))) session.client.rekey();
}

/**
 * Creates a ledger as one action: its first key, wrapped for its creator, the creator's member
 * record, the `ledger` record and the inflow envelope, with `records` (docs/sync.md §8.3).
 */
export async function createLedger(
  session: Session,
  name: string,
  records: Map<string, Fields> = new Map(),
  now = Date.now()
): Promise<string> {
  const space = newSpace();
  const { key, writes } = newLedgerKey(space, session.me, now);
  session.keys.add(space, key);
  const all = new Map(records);
  if (!all.has("ledger")) all.set("ledger", name ? { name, created: now } : { created: now });
  if (!all.has(INFLOW_ID)) all.set(INFLOW_ID, { name: "To Be Budgeted", created: now });
  const cells: Write[] = [...writes];
  for (const [record, fields] of all)
    for (const [field, value] of Object.entries(fields))
      cells.push({ space, record, field, value });
  await session.client.set(cells, { register: space });
  return space;
}

/** Creates a ledger from a ledger file */
export const importLedger = (session: Session, file: unknown, now = Date.now()) =>
  createLedger(session, "", ledgerFileRecords(file, now), now);

/** The ledgers a replica holds: spaces with a live `ledger` record */
export function ledgersIn(replica: Replica): { space: string; name: string }[] {
  return replica.spaceIds().flatMap((space) => {
    const value = (field: string) => replica.value({ space, record: "ledger", field });
    return typeof value("created") === "number" && value("deleted") !== true
      ? [{ space, name: text(value("name")) }]
      : [];
  });
}
