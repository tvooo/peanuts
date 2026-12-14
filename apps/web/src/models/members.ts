import {
  decodeKey,
  encodeKey,
  fingerprintOf,
  type Meta,
  newSpaceKey,
  type Wrap,
  type Write,
  wrapKey,
  writable,
} from "@peanuts/sync";
import type { Session } from "./session";

/** Someone with a `u_` record in a ledger (docs/sync.md §8.4) */
export interface Member {
  fingerprint: string;
  publicKey: Uint8Array;
  removed: boolean;
  me: boolean;
  verified: boolean;
  /** From the user's `v_` record for them */
  name?: string;
}

/** A ledger's members: its `u_` records whose public key hashes to their fingerprint */
export function membersOf(session: Session, space: string): Member[] {
  const { replica } = session.client;
  return [...replica.recordIds(space, "u")].flatMap((record) => {
    const fingerprint = record.slice(2);
    const publicKey = decodeKey(replica.value({ space, record, field: "publicKey" }));
    if (!publicKey || fingerprintOf(publicKey) !== fingerprint) return [];
    const me = fingerprint === session.me.fingerprint;
    const verified = me || session.keys.verifiedKey(fingerprint) !== undefined;
    const removed = session.keys.removed(space, fingerprint);
    return [{ fingerprint, publicKey, removed, me, verified, name: nameOf(session, fingerprint) }];
  });
}

/** The name in a verified person's `v_` record */
export function nameOf(session: Session, fingerprint: string): string | undefined {
  const space = session.keys.personalSpace;
  if (!space || !session.keys.verifiedKey(fingerprint)) return undefined;
  const name = session.client.replica.value({ space, record: `v_${fingerprint}`, field: "name" });
  return typeof name === "string" && name ? name : undefined;
}

/**
 * After a sync: this person's `u_` record in ledgers they got access to, and wraps of the keys
 * they hold, up to the current one, for every verified member who isn't removed and lacks one
 * (docs/sync.md §8.3)
 */
export function memberWrites(session: Session, meta: Meta, now: number): Write[] {
  const { me, keys } = session;
  const { replica } = session.client;
  const personal = keys.personalSpace;
  const writes: Write[] = [];
  for (const space of writable(meta)) {
    if (space === personal) continue;
    const mine = `u_${me.fingerprint}`;
    if (!replica.has(space, mine)) {
      writes.push(
        { space, record: mine, field: "publicKey", value: encodeKey(me.publicKey) },
        { space, record: mine, field: "created", value: now }
      );
      continue;
    }
    if (keys.removed(space, me.fingerprint)) continue;
    const held = keys.toWrap(space);
    for (const member of membersOf(session, space)) {
      if (member.me || member.removed || !member.verified) continue;
      for (const key of held) {
        const record = `k_${key.id}`;
        const field = `to_${member.fingerprint}`;
        if (!replica.get({ space, record, field }))
          writes.push({ space, record, field, value: wrapKey(space, key, me, member) });
      }
    }
  }
  return writes;
}

/** Verifies a person: their `v_` record in the personal space, under the personal key (§8.4) */
export async function verifyPerson(
  session: Session,
  publicKey: Uint8Array,
  name: string,
  now: number
) {
  const space = session.keys.personalSpace;
  if (!space) throw new Error("This device hasn't synced yet");
  const record = `v_${fingerprintOf(publicKey)}`;
  const writes: Write[] = session.client.replica.has(space, record)
    ? []
    : [
        { space, record, field: "created", value: now },
        { space, record, field: "publicKey", value: encodeKey(publicKey) },
      ];
  await session.client.set([...writes, { space, record, field: "name", value: name }]);
}

/**
 * Removes a member, and makes a new key later than every key held, which excludes them and
 * whoever a key held excludes (§8.3)
 */
export async function removeMember(
  session: Session,
  space: string,
  fingerprint: string,
  now: number
) {
  const created = Math.max(now, (session.keys.latest(space) ?? 0) + 1);
  // Not those whose `u_` alone says removed: the server could have written it
  const excludes = [fingerprint, ...session.keys.keysOf(space).flatMap((k) => k.excludes)];
  const { key, writes } = newSpaceKey(space, session.me, created, excludes);
  session.keys.add(space, key);
  await session.client.set([
    { space, record: `u_${fingerprint}`, field: "removed", value: now },
    ...writes,
  ]);
}

/** A ledger shared with this person that they can't read yet */
export interface Waiting {
  space: string;
  /** Fingerprints of people who wrapped a key for this person, but aren't verified */
  unverified: string[];
}

const isWrap = (v: unknown): v is Wrap =>
  typeof v === "object" && v !== null && typeof (v as Wrap).from === "string";

/** Spaces of `writable` without a readable `ledger` record */
export function waitingLedgers(session: Session, writable: string[]): Waiting[] {
  const { replica } = session.client;
  const personal = session.keys.personalSpace;
  const me = session.me.fingerprint;
  return writable.flatMap((space) => {
    const created = replica.value({ space, record: "ledger", field: "created" });
    if (space === personal || typeof created === "number") return [];
    const unverified = new Set<string>();
    for (const record of replica.recordIds(space, "k")) {
      const wrap = replica.value({ space, record, field: `to_${me}` });
      if (isWrap(wrap) && wrap.from !== me && !session.keys.verifiedKey(wrap.from))
        unverified.add(wrap.from);
    }
    return [{ space, unverified: [...unverified] }];
  });
}
