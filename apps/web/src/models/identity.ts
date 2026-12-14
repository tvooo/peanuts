import {
  emptyMeta,
  encodeKey,
  expiredEnrollments,
  type Identity,
  identityPublicKey,
  identityWrites,
  type Meta,
  newEnrollment,
  newRecoveryCode,
  openEnrollment,
  openForDevice,
  type Person,
  type Post,
  pair,
  recoverIdentity,
  type Storage,
  sealForDevice,
  storeIdentity,
  type Write,
  wrapKey,
} from "@peanuts/sync";
import { memberWrites } from "./members";
import type { Session } from "./session";

/** The person's own space, once a sync listed it */
export const personalSpace = (meta: Meta) =>
  meta.spaces.find((s) => s.personal && s.access === "write")?.id;

/**
 * Whose identity the personal space holds (docs/sync.md §8.2): `unknown` before the first sync,
 * `missing` until a device writes one
 */
export type IdentityStatus = "unknown" | "missing" | "mine" | "other";

export function identityStatus(session: Session, meta: Meta): IdentityStatus {
  const space = personalSpace(meta);
  if (!space) return "unknown";
  const key = identityPublicKey(session.client.replica, space);
  if (!key) return "missing";
  return key === encodeKey(session.me.publicKey) ? "mine" : "other";
}

const recoveryAd = (me: Identity) => `peanuts/recovery|${encodeKey(me.publicKey)}`;

/**
 * Runs after each sync, holding the sync lock: writes this device's identity if the personal
 * space has none, keeping the recovery key until the user stored it. With the identity, nulls
 * expired enrollments, and writes member records and key wraps. Returns whether it wrote.
 */
export async function settleIdentity(session: Session, now: number): Promise<boolean> {
  const { client, storage, me } = session;
  const meta = await client.meta();
  const space = personalSpace(meta);
  if (!space) return false;
  // Another tab may have written it, and not told this one yet
  if (!(await storage.transaction((tx) => tx.hasRecord(space, "identity")))) {
    const code = newRecoveryCode();
    const recovery = await sealForDevice(await storage.deviceKey(), recoveryAd(me), code);
    await storage.transaction(async (tx) => tx.setMeta({ ...(await tx.meta()), recovery }));
    await client.set(identityWrites(space, me, code, now));
    return true;
  }
  if (identityStatus(session, meta) !== "mine") return false;
  const writes = [
    ...expiredEnrollments(client.replica, space, now),
    ...memberWrites(session, meta, now),
  ];
  if (writes.length) await client.set(writes);
  return writes.length > 0;
}

/** The recovery key to show until the user confirms they stored it, once the server holds it */
export async function pendingRecovery(session: Session): Promise<string | undefined> {
  const { storage, me } = session;
  const meta = await session.client.meta();
  if (!meta.recovery || identityStatus(session, meta) !== "mine") return undefined;
  const queued = await storage.transaction(async (tx) =>
    (await tx.outbox()).some((e) => e.record === "identity")
  );
  if (queued) return undefined;
  return openForDevice(await storage.deviceKey(), recoveryAd(me), meta.recovery);
}

export const confirmRecovery = (storage: Storage) =>
  storage.transaction(async (tx) => tx.setMeta({ ...(await tx.meta()), recovery: undefined }));

/**
 * Takes the person's identity on this device (docs/sync.md §8.5): wraps the keys of local
 * ledgers for it and removes the device's own identity from them, then keeps it under the
 * device key. Open the session again after.
 */
export async function enroll(session: Session, identity: Identity, now: number) {
  const { client, keys, storage, me } = session;
  const { replica } = client;
  const personal = personalSpace(await client.meta());
  const writes: Write[] = [];
  for (const space of replica.spaceIds()) {
    if (space === personal) continue;
    const held = keys.keysOf(space);
    for (const key of held) {
      const record = `k_${key.id}`;
      const field = `to_${identity.fingerprint}`;
      if (!replica.get({ space, record, field }))
        writes.push({ space, record, field, value: wrapKey(space, key, identity, identity) });
    }
    if (!held.length) continue;
    const member = `u_${identity.fingerprint}`;
    if (!replica.has(space, member))
      writes.push(
        { space, record: member, field: "publicKey", value: encodeKey(identity.publicKey) },
        { space, record: member, field: "created", value: now }
      );
    // Nobody holds its private key, so the ledger key stays
    const old = `u_${me.fingerprint}`;
    const retire =
      me.fingerprint !== identity.fingerprint &&
      replica.has(space, old) &&
      !keys.removed(space, me.fingerprint);
    if (retire) writes.push({ space, record: old, field: "removed", value: now });
  }
  if (writes.length) await client.set(writes);
  const stored = await storeIdentity(await storage.deviceKey(), identity, now);
  await storage.transaction(async (tx) =>
    tx.setMeta({ ...(await tx.meta()), identity: stored, recovery: undefined })
  );
}

/** Enrolls with the recovery key; false if it doesn't open the personal space's identity */
export async function enrollByRecovery(session: Session, code: string, now: number) {
  const space = personalSpace(await session.client.meta());
  const identity = space && recoverIdentity(session.client.replica, space, code);
  if (!identity) return false;
  await enroll(session, identity, now);
  return true;
}

/** Enrolls with a link's secret, then nulls the enrollment; false if it doesn't open */
export async function enrollByLink(session: Session, secret: Uint8Array, now: number) {
  const space = personalSpace(await session.client.meta());
  const opened = space && openEnrollment(session.client.replica, space, secret);
  if (!space || !opened) return false;
  await enroll(session, opened.identity, now);
  await session.client.set([{ space, record: opened.record, field: "identity", value: null }]);
  return true;
}

/** Writes an enrollment for a new device, and gives its secret; push it before showing the link */
export async function addEnrollment(session: Session, now: number) {
  const meta = await session.client.meta();
  const space = personalSpace(meta);
  if (!space || identityStatus(session, meta) !== "mine") return undefined;
  const { secret, writes } = newEnrollment(space, session.me, now);
  await session.client.set(writes);
  return secret;
}

/**
 * Pairs this device with a code (docs/sync.md §4). The first person it pairs as owns its data;
 * `owner` differs from `person` if the code was another person's.
 */
export async function pairDevice(
  storage: Storage,
  post: Post,
  code: string,
  device: string,
  client: "web" | "native"
): Promise<{ error: string } | { person: Person; owner: Person; token?: string }> {
  const answer = await pair(post, code, device, client);
  if ("error" in answer) return answer;
  const owner = await storage.transaction(async (tx) => {
    const meta = await tx.meta();
    const owner = meta.owner ?? answer.person;
    await tx.setMeta({ ...meta, paired: answer.person, owner });
    return owner;
  });
  return { person: answer.person, owner, token: answer.token };
}

/** Whether syncing is for the person whose data this device holds */
export const canSync = (meta: Meta) =>
  meta.paired !== undefined && meta.owner?.id === meta.paired.id;

/** Discards this device's data and identity, for the person it's paired as. Reload after */
export const discardData = (storage: Storage) =>
  storage.transaction(async (tx) => {
    const meta = await tx.meta();
    for (const space of new Set((await tx.all()).map((c) => c.space))) await tx.dropSpace(space);
    await tx.setMeta({ ...emptyMeta(), paired: meta.paired, owner: meta.paired });
  });
