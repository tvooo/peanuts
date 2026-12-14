# Sync

Clients hold all data and work offline. The server stores and forwards cells and never interprets values; clients encrypt them (§7). A ledger is a space.

"Bytes" means UTF-8 bytes. All ordering below is by unsigned byte, never by locale. Timestamps (`ms`) are integer milliseconds since the Unix epoch, UTC.

## 1. Cells

| Part | Format |
|---|---|
| `space` | `s_` + 32 lowercase hex digits |
| `record` | type prefix + `_` + 32 lowercase hex digits (§9), or a fixed ID: `ledger`, `identity` |
| `field` | 1–64 bytes of `A–Z a–z 0–9 _` |
| `value` | text, at most 65536 bytes; opaque to the server; encrypted (§7) except in key records (§8) |
| `hlc` | 35-byte clock, §2 |

- The server checks `space`, `field`, `value` length and `hlc` as above. A `record` is any 1–64 bytes of `A–Z a–z 0–9 _` to the server.
- Clients store and sync unknown prefixes and fields unchanged and don't show them.
- New record IDs use 128 random bits. Derived IDs are the type prefix + `_` + the first 32 hex digits of SHA-256 of the given UTF-8 string.
- A value's plaintext is JSON without whitespace, object keys in the order shown in §9, strings escaped as `JSON.stringify` does. Unpaired surrogates become U+FFFD first. Received values are kept and forwarded unchanged.
- An absent cell means the field's default. A value that doesn't decrypt, doesn't parse or has the wrong shape is kept, synced and read as the default. Unknown object keys are ignored.

### Merge

Of two versions of a cell, the one with the greater `hlc` wins. If equal, the one with the greater `value` bytes wins: the value as stored and sent, so ciphertext for encrypted cells. Server and clients use this rule everywhere; "apply" below means this merge.

## 2. Clock

`mmmmmmmmmmmmm-cccc-nnnnnnnnnnnnnnnn`: 13 decimal digits of ms, 4 lowercase hex digits of counter, 16 lowercase hex digits of node. Byte order is clock order.

- **Node:** 64 random bits per installation. An installation copied or restored to another device takes a new node.
- **Wall time:** device time + offset. After each response, offset is `serverTime` − device time if they differ by more than 60 s, otherwise 0.
- **Tick:** with last clock `(m, c)` and wall `w`: if `w > m`, use `(w, 0)`; otherwise `(m, c + 1)`; if the counter passes `ffff`, use `(m + 1, 0)`.
- **Observe:** for every received cell, even one that loses, last clock becomes the greater of itself and the cell's `(m, c)`.
- One user action takes one tick, shared by its cells. An action writes each cell at most once.
- The last clock is read and written in the same storage transaction as the cells, and the cells are encrypted inside it (§7). In the browser this is one IndexedDB read-write transaction that includes the clock store, so tabs can't allocate the same clock.
- **Minimal clock:** `0000000000000-0000-0000000000000000`, used only for generated occurrences (§9.5).

## 3. Server storage

```sql
CREATE TABLE cells (
  space  TEXT NOT NULL,
  record TEXT NOT NULL,
  field  TEXT NOT NULL,
  value  TEXT NOT NULL,
  hlc    TEXT NOT NULL,
  seq    INTEGER NOT NULL UNIQUE,
  PRIMARY KEY (space, record, field)
);
CREATE INDEX cells_by_space ON cells (space, seq);
```

- A winning cell replaces the stored one and takes the next `seq`. `seq` is one counter for the database, never reused. Others are ignored, so retries are harmless.
- Cells are never deleted.
- The database has an ID of 32 random hex digits.
- A person has `write` or `none` access to a space. Revoking sets `none`; the row stays. Every person has one personal space; it holds their identity (§8), not a ledger.
- A device token belongs to exactly one person and has that person's access.
- A space's `name` is for the operator; a ledger's name is encrypted in its `ledger` record.
- The CLI, `peanuts-server [-db file] <command>`: `serve`, `people`, `people add <name>` (which creates the personal space), `codes <person>`, `access <space> <person> write|none` (not for personal spaces), `devices`, `revoke <device>`, `backup <file>` and `restore <file>` (§6).

## 4. HTTP

JSON over HTTPS. The web app is served from the same origin. Wrap handlers in `http.NewCrossOriginProtection()`; send no CORS headers.

Errors: status and `{"error":"<code>","serverTime":ms}`, plus listed fields.

| Status | Code | Client |
|---|---|---|
| 400 | `bad_request`, `unsupported_protocol` | Stop and show; keep the outbox |
| 401 | `unauthorized` | Keep all data; ask to pair again |
| 403 | `bad_code` (`/pair`), `cross_origin` | Show |
| 409 | `database_changed` (+ `database`) | §6 |
| 409 | `cursor_ahead` | Stop and show; the operator must run `restore` |
| 409 | `clock_ahead` | §5 |
| 409 | `space_taken` (`/spaces`) | Show; the ledger stays local |
| 413 | `too_large` | Send fewer cells |
| 429 | `slow_down` | Retry later |
| 5xx, network | | Retry after 1 s, doubling to 5 min |

### `POST /sync`

```json
{"protocol":1,"database":"<id or null>",
 "push":[{"space":"…","record":"…","field":"…","value":"c1.…","hlc":"…"}],
 "cursors":{"s_…":41}}
```
```json
{"database":"<id>","serverTime":1764691200000,
 "spaces":[{"id":"s_…","name":"","personal":false,"access":"write"}],
 "cells":[{"space":"…","record":"…","field":"…","value":"…","hlc":"…","seq":42}],
 "cursors":{"s_…":42},"more":false}
```

`value` is a JSON string holding the cell's text.

The server handles a request in one transaction, checking in this order; any failure applies nothing:

1. Request shape, at most 500 pushed cells, body at most 4 MiB.
2. `database`, if not null, is the server's ID, else `database_changed`.
3. No cursor exceeds the highest `seq` issued, else `cursor_ahead`.
4. No pushed `hlc` is more than 300000 ms ahead of server time, else `clock_ahead`.

It then merges pushed cells in request order, skipping cells in spaces the person can't write, and reads the pull.

- **Pull:** cells in the person's `write` spaces with `seq` above that space's cursor (absent: 0), by ascending `seq`. A page has at most 5,000 cells and stops after the cell that takes its values past 4 MiB.
- `cursors` holds, per `write` space, the last `seq` in the page, or the requested cursor (absent: 0) if it has none. `more` says whether cells remain.
- `spaces` lists every space the person has a row for, including `none`.

### `POST /spaces`

`{"id":"s_…"}` → `{"id":"s_…"}`. Creates a space that isn't personal, with an empty name, and gives the caller `write`. If it exists and the caller has `write`, nothing changes. Otherwise `space_taken`.

Sharing a ledger is a CLI command (`access`). The app shows a ledger's space ID for it.

### `POST /codes`

`{}` → `{"code":"ABCD-EFGH","expires":ms}`: a pairing code for the caller's own person, as the CLI prints.

### `GET /events`

Server-sent events. On connect and after each change: `data: {"space":"s_…","seq":42}` per readable space. A comment every 25 s keeps it open. When the person's access changes or the token is revoked, the server sends `event: end` with `data: {}` and closes the stream. Clients sync at once on it, and also when a stream closes otherwise. Clients sync after connecting and whenever `seq` exceeds their cursor.

### `POST /pair`

`{"code":"ABCD-EFGH","device":"Tim's Mac","client":"web"}` (or `"native"`) → `{"database":"…","person":{"id":"…","name":"…"}}`.

- A CLI command or `/codes` gives the code for a person: 8 Crockford base-32 characters, single use, valid 10 minutes. At most 5 unexpired codes per person, else `slow_down`. Case and hyphens are ignored. At most 10 attempts per minute across the server.
- The token is 32 random bytes in unpadded base64url, stored as SHA-256, and revoked by CLI.
- `web`: cookie `__Host-peanuts`; `Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=34560000`, renewed on each `/sync`.
- `native`: the response also has `token`, sent as `Authorization: Bearer`.
- Pairing again keeps local data and node. The first person a device pairs as owns its data. Paired as someone else, it doesn't sync, and offers to discard the data or to pair again.

## 5. Client sync

- A user action writes its cells and their outbox entries in one transaction. The outbox holds cell keys and clocks in insertion order; a rewritten cell moves to the end.
- A ledger created on this device is registered with `/spaces` before its cells are pushed. Before a device's first sync, every local ledger was created on it.
- Sync sends up to 500 outbox cells, within the body limit, with the cursors, applies the page and stores its cursors in one transaction, and repeats until `more` is false and the outbox has no cells in spaces the last response listed as `write`.
- After a 200, an outbox entry is removed if its clock still equals the pushed one and the response lists its space as `write`. A pulled cell that wins also removes its entry.
- Sync on launch, on foreground, after edits, on an event, when the network returns, and on retry. One sync runs at a time; browser tabs use a Web Lock, and tell other tabs which cells changed.

### `clock_ahead`

1. Set the offset from `serverTime`. Keep the last clock, so edits made before step 3 still win locally.
2. Pull everything from cursor 0 with an empty push, noting the greatest pulled clock.
3. In one transaction, take the outbox cells that are own-node with ms above server time, or any node with ms more than 300000 ahead of it. Set the last clock to the greatest of the pulled clocks and the outbox clocks not taken. Map each distinct taken clock, ascending, to a new tick; re-encrypt each taken cell for its new clock with the key it had (§7) and write it to the local cells and outbox.
4. Sync.

Server time in step 3 is the offset wall time.

### Lost access

- **`none`:** delete the space's cells, outbox entries, cursor and keys. In the first response after `database_changed`, ask the user first; if they refuse, keep the space and don't push to it until it's `write` again.
- **Absent from `spaces`:** register it with `/spaces` if it was created on this device or the database changed (§6); otherwise keep everything, don't push, and tell the user.

## 6. Backup and recovery

- `peanuts-server backup <file>` uses `VACUUM INTO` and is safe while the server runs. Run it daily, keep 14, and copy them off the host. Backups hold ciphertext, public keys and wrapped keys only, so any storage will do.
- `restore <file>` requires a stopped server, installs the file, assigns a new database ID, drops pairing codes and keeps the replaced database. Revocations in the replaced database are carried over, matched by device ID and token hash; if it's unreadable, devices revoked after the backup must be revoked again. It lists the active devices. An interrupted `restore` leaves the old or the new database in place. Don't copy a backup into place by hand.
- On `database_changed`, a client stores the new ID, sets all cursors to 0, puts every local cell in the outbox, registers its ledgers absent from `spaces`, and syncs. Cells any client still has are recovered.
- Devices paired after the backup pair again. Access granted after it is granted again by CLI.

## 7. Encryption

Every value is encrypted except in key records (§8): `identity`, `e_`, `u_` and `k_`. A ledger's cells use its current ledger key (§8.3); other personal-space cells use the personal key (§8.2). A key opens values only in its own space: a ledger key in the space whose `k_` record holds it, the personal key in the personal space.

- **Cipher:** ChaCha20-Poly1305 (RFC 8439), 256-bit key, random 96-bit nonce per value.
- **Associated data:** `peanuts/c1|<space>|<record>|<field>|<hlc>|<keyId>`. The server can't move a value to another cell or clock.
- **Wire value:** `c1.<keyId>.<payload>`: `keyId` is 32 lowercase hex digits, `payload` is nonce ‖ ciphertext ‖ tag in unpadded base64url.
- **Plaintext limit:** 49000 bytes, which keeps the wire value under 65536. Clients refuse longer values before writing.
- Encryption is synchronous and runs inside the storage transaction that ticks the clock: the clock is part of the associated data, and an IndexedDB transaction ends at its first unrelated await.
- Storage holds wire values. Plaintext exists only in memory, and in the snapshot under the device key (§7.1).
- A value that doesn't decrypt (unknown key, bad tag) reads as the default; the client says the ledger has unreadable cells and decrypts them once it holds the key.
- Devices generating the same occurrence write different ciphertext under the same clock; the merge picks one by bytes.
- **The server sees:** who can access which space, record IDs and type prefixes, field names, clocks (when, and from which installation), value sizes, and key records. Not amounts, names, dates, notes or links.
- The server serves the web app. Altered code could read what the page decrypts; this is accepted.

### 7.1 Snapshot

Decrypting every cell at launch takes about half a second for 80,000 cells, so each device keeps one snapshot of its decrypted cells and decrypts only what changed since. It isn't synced.

- **Versions:** each storage transaction that changes cells takes the next local version and stamps the records it writes with it. Dropping a space also takes one, and discards the snapshot.
- **Contents:** JSON of every cell's clock and parsed value, or for a value that doesn't decrypt, its wire value. Encrypted with AES-256-GCM under the device key (§8.2), a random 96-bit IV, and associated data `peanuts/snapshot|<version>`.
- **Version:** the greatest version up to which the device has applied every change, from itself and other tabs. A snapshot replaces the stored one only if its version is greater, and not less than the last dropped space's.
- **Launch:** in one transaction, read the snapshot and the records stamped after its version; then decrypt the snapshot, and those records' cells over it. Without a snapshot, or if it doesn't decrypt, decrypt every cell.
- **Writing:** when the app goes to the background, and after a launch, sync or import that decrypted or wrote many cells.

## 8. Keys

### 8.1 Primitives

| Use | Web | iOS |
|---|---|---|
| Encryption | ChaCha20-Poly1305, `@noble/ciphers` | CryptoKit `ChaChaPoly` |
| Key agreement | X25519, `@noble/curves` | CryptoKit `Curve25519.KeyAgreement` |
| Key derivation | HKDF-SHA256, `@noble/hashes` | CryptoKit `HKDF<SHA256>` |
| Hash | SHA-256 | CryptoKit `SHA256` |
| Randomness | `crypto.getRandomValues` | `SystemRandomNumberGenerator` |

`HKDF(ikm, info)` is HKDF-SHA256 with an empty salt and 32 bytes of output. `seal(key, ad, plaintext)` encrypts with a random nonce and gives `{"nonce":"…","box":"…"}`, both unpadded base64url. Public keys are 32 bytes in unpadded base64url.

### 8.2 Identity

Each person has one X25519 keypair.

- **Fingerprint:** the first 32 hex digits of SHA-256 of the public key. Shown as 8 groups of 4 digits and as a QR code of the app's address with `#verify=<public key>` (§8.4).
- **Recovery key:** 150 random bits as 30 Crockford base-32 characters, shown in 6 groups of 5. Input ignores case, spaces and hyphens, and reads `I` and `L` as `1`, `O` as `0`. `recoveryKey = HKDF(normalized characters, "peanuts/recovery")`.
- **Personal key:** `HKDF(private key, "peanuts/personal")`, key ID the first 32 hex digits of SHA-256 of `personal|<fingerprint>`.
- **Device key:** each device keeps the private key wrapped by a key that never leaves it: on the web a non-extractable AES-GCM `CryptoKey` in IndexedDB, on iOS a Keychain item. Unlocking unwraps it into memory at launch. The device key is made on first launch and also encrypts the snapshot (§7.1).

| `identity` field (personal space) | Value |
|---|---|
| `created` | ms |
| `publicKey` | public key |
| `recovery` | `seal(recoveryKey, "peanuts/identity|<space>|<publicKey>", private key)` |

- A device creates an identity on first launch and keeps it, the private key under the device key, so local ledgers work unpaired.
- On first sync, if the personal space has no `identity`, the device writes its own and syncs again; one tab does this, holding the sync lock. Once the server holds it, the device shows the recovery key and asks until the user confirms they stored it; it keeps the recovery key under the device key until then. If the personal space has another identity, the device enrolls (§8.5).

### 8.3 Ledger keys

A ledger has one or more 256-bit keys, each with a random key ID, in record `k_<keyId>`:

| Field | Value |
|---|---|
| `created` | ms |
| `excludes` | fingerprints of removed members, sorted; absent for none |
| `to_<fingerprint>` | `{"from":"<fingerprint>","nonce":"…","box":"…"}`: the key wrapped for that member |

- **Wrap:** `ad = "peanuts/wrap|<space>|<keyId>|<created>|<excludes, comma-separated>|<from>|<to>"`, `wrapKey = HKDF(X25519(sender private, recipient public), ad)`, then `seal(wrapKey, ad, ledger key)`. A recipient accepts a wrap only if `from` is itself, or a verified member its person approved for the ledger (§8.4). A changed `created` or `excludes` makes the wraps fail to open, so the server can withhold a key but not re-date it or lift an exclusion.
- **Current key:** writers use the key with the greatest (`created`, key ID) of those they hold wrapped by themselves or by an approved member who isn't removed. Readers keep every key, also those from members removed since.
- Creating a ledger creates its first key, wraps it for the creator, and writes the creator's `u_` record, the `ledger` record and the inflow envelope.
- After each sync, a device wraps the keys it holds, up to its current key in (`created`, key ID), for every member that is verified, approved (§8.4) and not removed, and lacks a wrap of them. A device whose own `u_` record is removed wraps none. Keys later than the current one come only from removed members; passed on, they would become current for others.
- **Removing a member:** the operator sets their access to `none`; a remaining member's device writes `removed` on their `u_` record and creates a new key, which becomes current: its `created` is later than every key the device holds, and its `excludes` lists the member and everyone those keys exclude. The removed member keeps what they could read before. Until the operator acts, they can still write, so the app tells the user to ask the operator.
- **Limits:** key dates aren't signed by the key's maker. A member can make a key dated far ahead before they're removed; a device that got it from an approved member who isn't removed keeps it current after the removal if the remover's device never held it. And a removed member can still write values with the keys they hold, which others read; the server refuses them once the member's access is `none`.

### 8.4 Members and verification

Each ledger space has a record `u_<fingerprint>` per member:

| Field | Value | Default |
|---|---|---|
| `created` | ms | none |
| `publicKey` | public key | none |
| `removed` | ms or `null` | `null` |

A member counts as removed if their `u_` record says so, or if a key the device holds excludes them; `removed: null` doesn't undo an exclusion.

- A person who gets access to a ledger writes their `u_` record after the sync that lists the space. They can read it once a member they verified and approved wraps a key for them.
- Clients show a member by the name in the user's `v_` record for them, or by fingerprint.
- The app shows a ledger's space ID, for the operator's `access` command.
- **Verifying:** two people compare fingerprints in person, or one scans the other's QR code. A device that opens the QR code's address takes the fragment out of it and shows the fingerprint to confirm. The verifier's device writes `v_<fingerprint>` in the verifier's personal space, encrypted with the personal key, so the server can't add trust:

| `v_` field | Value |
|---|---|
| `created` | ms |
| `publicKey` | public key |
| `name` | string |

- Verification is per person, not per ledger. A `u_` record whose `publicKey` doesn't hash to its fingerprint is ignored.
- **Approving:** a person's devices exchange a ledger's keys only with members that person approved for it: they wrap keys only for them, and accept wraps only from them. So the server can't share a ledger by adding a `u_` record, nor slip in a key. Approval is per ledger, and written as `w_<derived ID>` (§9.3) in the approver's personal space, encrypted with the personal key, so all their devices share it. A person needs none for themselves.

| `w_` field | Value |
|---|---|
| `created` | ms |

- **Giving a key:** in the members dialog, a verified member who isn't removed and isn't approved has "Give key"; if they lack the current key, they show as waiting for a key.
- **Accepting:** joining never happens on its own. A ledger the person can't read, for which a verified member wrapped a key, shows "<name> shared this ledger" with "Accept", which approves that member. If the member isn't verified, it shows "Verify to read"; with no wrap, "Waiting for a key". Accepting only what they expect keeps a server from offering someone else's key to a newly set-up device whose own wraps it hides.
- A removal's new key reaches members through any device that holds it and approved them.

### 8.5 Enrolling a device

A new device needs the identity's private key, by one of:

- **Recovery key:** pair, sync the personal space, enter the recovery key, unwrap `identity.recovery`.
- **Link:** a paired device gets a code from `/codes` and makes a 256-bit secret. It writes `e_<first 32 hex digits of SHA-256(secret)>` in the personal space, pushes it, and shows the app's address with `#enroll=<code>.<secret in base64url>` as a link and QR code. The fragment never reaches the server. The new device takes it out of the address, pairs with the code, syncs, unwraps `identity`, and writes `identity` `null`. The paired device writes `identity` `null` once `expires` has passed.

| `e_` field | Value |
|---|---|
| `created` | ms |
| `identity` | `seal(HKDF(secret, "peanuts/enroll"), "peanuts/enroll|<space>|<record>", private key)`, or `null` |
| `expires` | ms, 10 minutes after `created` |

The device then wraps the keys of the ledgers it made before enrolling for the identity, writes the identity's `u_` record in them, and marks its former identity's `u_` record there `removed`, without a new key: no one holds the former identity's private key. Then it wraps the private key with its own device key.

### 8.6 Later: device lock

Optional per device, not synced: the device key is replaced by one derived from a passphrase (Argon2id, `@noble/hashes`, 64 MiB, 3 passes) or from a passkey (WebAuthn PRF) where the browser supports it; on iOS the Keychain item requires Face ID.

## 9. Data model

### 9.1 Rules

- Cells hold facts people entered or imported. Computed values (balances, assigned, available, To Be Budgeted, generation progress) are never stored.
- One user action writes one record where it can. Sync is atomic per cell: another device can see part of an action.
- Rules across records become warnings. Concurrent edits can break them (To Be Budgeted below zero, an overspent envelope), so clients show such states and never refuse them.
- History lives in domain records (moves), not in sync metadata.

### 9.2 Records

| Prefix | Record | Space |
|---|---|---|
| `ledger` (fixed) | Ledger settings | ledger |
| `a` | Account | ledger |
| `g` | Envelope group | ledger |
| `b` | Envelope | ledger |
| `p` | Payee | ledger |
| `t` | Transaction | ledger |
| `x` | Transfer | ledger |
| `m` | Move | ledger |
| `r` | Recurring template | ledger |
| `o` | Goal | ledger |
| `u`, `k` | Member, ledger key (§8) | ledger |
| `identity` (fixed), `e`, `v`, `w` | Identity, enrollment, verified person, approval (§8) | personal |

- Every ledger record has `created` (ms) and `deleted` (bool, default `false`). Creating a record writes `created` and its non-default cells. A record without `created` isn't shown. A record is **live** if it has `created` and isn't deleted.
- Dates are plain (`2026-12-09`); months are `2026-12`. Amounts are integer cents.
- Links are record IDs in the same space. A link reads as null if its record isn't live: a transaction shows as uncategorized or without payee, an envelope as ungrouped, and a move's side counts as To Be Budgeted. A transaction whose `account` isn't live, or a transfer whose `from` or `to` isn't live, is hidden and counts nowhere; clients warn while any exist. Deleting a group leaves its envelopes ungrouped. Clients don't offer to delete accounts, envelopes or payees that live records link to; accounts and envelopes can be archived instead.
- **Sorting by order:** by `order`, null last; then record ID.

| `ledger` field | Value | Default |
|---|---|---|
| `name` | string | `""` |
| `schema` | integer | `1` |

A client that knows a lower `schema` shows the ledger read-only and asks to be updated. Any change to what a stored value means or to how amounts are computed raises it.

| Account field | Value | Default |
|---|---|---|
| `name` | string | `""` |
| `type` | `"budget"` or `"tracking"` | `"budget"` |
| `archived` | bool | `false` |
| `order` | order key or `null` | `null` |

| Group field | Value | Default |
|---|---|---|
| `name` | string | `""` |
| `order` | order key or `null` | `null` |

| Envelope field | Value | Default |
|---|---|---|
| `name` | string | `""` |
| `group` | group ID or `null` | `null` |
| `order` | order key or `null`, within the group | `null` |
| `note` | string | `""` |
| `archived` | bool | `false` |
| `favorite` | bool | `false` |

The inflow envelope, "To Be Budgeted", has the derived ID from `inflow`.

| Payee field | Value | Default |
|---|---|---|
| `name` | string | `""` |
| `importNames` | array of strings, as on statements | `[]` |

| Transaction field | Value | Default |
|---|---|---|
| `account` | account ID or `null` | `null` |
| `date` | plain date or `null` | `null` |
| `payee` | payee ID or `null` | `null` |
| `postings` | array of `{"envelope":ID or null,"amount":int,"note":string}` | `[]` |
| `status` | `"open"` or `"cleared"` | `"open"` |
| `template` | template ID or `null` | `null` |
| `occurrence` | plain date or `null`; written by generating and converting (§9.5) | `null` |
| `importId` | string or `null` | `null` |
| `importPayee` | string or `null` | `null` |

A transaction's amount is the sum of its postings. A split is one cell, edited as a whole.

| Transfer field | Value | Default |
|---|---|---|
| `date` | plain date or `null` | `null` |
| `from`, `to` | account ID or `null` | `null` |
| `amount` | integer | `0` |
| `note` | string | `""` |
| `envelope` | envelope ID or `null` | `null` |
| `fromStatus`, `toStatus` | `"open"` or `"cleared"` | `"open"` |
| `fromImportId`, `toImportId` | string or `null` | `null` |

| Move field | Value | Default |
|---|---|---|
| `from`, `to` | envelope ID or `null` | `null` |
| `amount` | integer > 0 | `0` |
| `month` | month or `null` | `null` |
| `note` | string | `""` |
| `by` | fingerprint or `null` | `null` |

- What is assigned to envelope E in month M is the sum of `amount` over live moves to E for M, minus that over live moves from E for M. A move without `month` counts nowhere.
- `created` is when the move was made; `month` is the month it counts for; `by` is the fingerprint of the person who made it.
- Typing an envelope's assigned amount for a month changes, by the difference, the move between it and the inflow envelope for that month that the same person made that day without a note, deleting it at zero; without one, it writes a new move.

| Template field | Value | Default |
|---|---|---|
| `rule` | §9.5, or `null` | `null` |
| `account`, `payee` | ID or `null` | `null` |
| `envelope` | envelope ID or `null` | `null` |
| `amount` | integer | `0` |
| `note` | string | `""` |

| Goal field | Value | Default |
|---|---|---|
| `envelope` | envelope ID or `null` | `null` |
| `type` | `"available"` or `"monthly_assignment"` | `"available"` |
| `target` | integer | `0` |
| `archived` | bool | `false` |

### 9.3 Derived IDs

| Record | Prefix | Input |
|---|---|---|
| Inflow envelope | `b` | `inflow` |
| Record read from a ledger file | its own | `file\|<old ID>` |
| Generated occurrence | `t` | `occurrence\|<template>\|<date>` |
| Template converted from a transaction | `r` | `template\|<transaction>` |
| Transaction from a statement row | `t` | `import\|<account>\|<importId>` |
| Transfer converted from a transaction | `x` | `convert\|<transaction>` |
| Transaction converted from a transfer | `t` | `convert\|<transfer>` |
| Approval of a member of a ledger | `w` | `approve\|<space>\|<fingerprint>` |

### 9.4 Writing derived records

- **Statement rows:** a row creates its transaction only if that record has no cell locally, with the action's clock. A deleted imported transaction stays deleted when the row is imported again. Matching a row to a transfer writes that side's import ID and status.
- **Conversions:** one action writes the target's cells, `deleted` `false` if the target has that cell, and `created` last, then `deleted` `true` on the source. Devices converting the same record make one target.
- **Ledger files:** a file is first migrated to the current file version. Importing writes every record with derived IDs, the inflow envelope with its own, and drops posting IDs. A move's `month` and `created` come from the file's `month` and `created_at`. Templates convert as in §9.5. Export writes the file format from live records.

### 9.5 Repeats

As Horizons' repeats, except that an occurrence is a payment: none is skipped, and none is completed.

```json
{"every":1,"unit":"month","weekdays":null,"day":31,"start":"2026-12-01","end":null}
```

- `unit`: `day`, `week`, `month`, `year`. `every` ≥ 1. Keys in this order; `weekdays`, `day` and `end` may be `null`.
- `weekdays` (ascending, Monday = 1, at least one) is required for weeks and ignored otherwise.
- `day` (1–31), for months and years: the day of the month, clamped to the month's last day, so `31` is the last day. `null` means the day of `start`. Years use the month of `start`.
- **Dates**, from `start` on and up to `end` if set: every `every` days; the weekdays of every `every`th Monday-based week counted from the week of `start`; or `day` of every `every`th month (12 per year) counted from the month of `start`.
- Changing a rule also sets a `start` of today or later.

**Occurrences** of a template are the transactions in its ledger with that `template` and a non-null `occurrence`. One is **upcoming** while its `date` is after today, and **due** from then on. It is **touched** if any of its cells has a clock other than the minimal one.

**Generating:** every client, at launch, after each sync attempt, after writing a template and when the local date changes, for each live template with a rule and a live `account`:

- The **horizon** is the rule's first date after today; if there is none, nothing is generated.
- The **floor** is the greatest `occurrence` of the template's occurrences, live or not, except those hidden by rule 1 below; with none, the day before `start`.
- For each date `d` of the rule with floor < `d` ≤ horizon, it writes the occurrence `occurrence|<template>|<d>` (§9.3) unless that record has any cell locally: `account`, `date` (`d`), `payee`, `postings` (one, from the template's `envelope`, `amount` and `note`), `template`, `occurrence` (`d`) and `created` (00:00 UTC on `d`), all with the minimal clock, omitting defaults and links that read as null.

So there is always one upcoming occurrence, every missed date is generated, edits win over generated cells, and a deleted or edited occurrence is never generated again.

**Showing:** an untouched occurrence is hidden, shown nowhere and counted nowhere, while its template is live, has a rule, and:

1. its `occurrence` is on or after the rule's `start` but isn't a date of the rule: it was generated under an older rule; or
2. it's upcoming, and the template has another live upcoming occurrence, not hidden by rule 1, that is touched or has a smaller (`occurrence`, ID).

Nothing is written, so all devices with the same cells show the same.

**Converting** a transaction makes it the first occurrence of a new template. The template's ID string is `template|<transaction>` (prefix `r`), so devices converting the same transaction make one template. With the action's clock, in this order: the transaction's `template` and `occurrence` (its `date`); then the template's `rule` (`start` the transaction's `date`), `account` and `payee` from the transaction, `envelope` and `note` from its first posting, `amount` its total, omitting defaults, `deleted` false if it has that cell, and `created` last.

**Deleting** a template also deletes, with the same tick, its untouched occurrences that are upcoming or hidden by rule 1. Its other occurrences stay as ordinary transactions.

**Ledger files** hold RRULE strings: weekly or every other week on weekdays, and monthly or yearly on a day or the last day (`BYMONTHDAY=-1`, which becomes `day` 31). All convert. The rule's `start` is the old rule's first date after `last_generated_date`, or on or after the old start if that's null. Transactions with the template's `recurring_template_id` become its occurrences, with `occurrence` their `date`.

### 9.6 Order keys

Digits are `0-9A-Za-z` (values 0–61). A key is an integer part and a fraction. The head letter gives the integer part's length: `a`–`z` is 2–27, `Z`–`A` is 2–27. The fraction never ends in `0`. `A` + 26 × `0` (the smallest integer) isn't a key by itself. Anything else reads as null.

`between(a, b)`, with `a < b` and null for an open end; `int` and `frac` are a key's parts:

| Case | Result |
|---|---|
| both null | `a0` |
| `a` null | if `int(b)` is smallest: `int(b) + mid("", frac(b))`; else `int(b)` if less than `b`; else `dec(int(b))` |
| `b` null | `inc(int(a))`, or if there's none, `int(a) + mid(frac(a), null)` |
| `int(a) = int(b)` | `int(a) + mid(frac(a), frac(b))` |
| otherwise | `inc(int(a))` if it exists and is less than `b`; else `int(a) + mid(frac(a), null)` |

`mid(a, b)`:
1. If `b` isn't null, take the longest common prefix, reading `a` as padded with `0`. If it has `n > 0` digits, return it + `mid(a[n:], b[n:])`.
2. `x` = first digit of `a`, or 0 if empty. `y` = first digit of `b`, or 62 if null.
3. If `y − x > 1`, return the digit `floor((x + y + 1) / 2)`.
4. If `b` isn't null and is longer than 1, return its first digit.
5. Return digit `x` + `mid(a[1:], null)`.

`inc` adds 1 to the digits after the head, with carry. On overflow: `Z` gives `a0`; `z` gives none; otherwise the next head, all digits `0`, with one digit more from `a` up and one less up to `Z`. `dec` mirrors it: on underflow `a` gives `Zz`; `A` gives none; otherwise the previous head, all digits `z`, one digit less down to `a` and one more below `Z`.

If a neighbour's key is null or the two are equal, first write new keys, in shown order, to the fewest records that make room.

## 10. Conflicts

| Case | Result |
|---|---|
| Different fields | Both survive |
| Same field, including notes | Greater `(hlc, value)` wins |
| Same cell, same clock | Greater value wins |
| Retry of a pushed cell | No effect |
| Delete vs. edit | Deleted; undo writes `deleted` false and shows the edit |
| Moves for one envelope and month on two devices | All count |
| Assigned amount typed over the same old amount by two people | Both differences count |
| Assigned amount typed by one person on two devices the same day | The greater clock wins |
| Same move changed on two devices | Greater wins |
| Split edited on two devices | The whole split with the greater clock wins |
| Split vs. date, payee or status | Both survive |
| Same statement row imported on two devices | One transaction; fields merge |
| Imported transaction deleted, row imported again | Stays deleted |
| Both sides of a transfer imported on two devices | Two transfers; the import matcher offers to merge them |
| Same record converted on two devices | One target |
| Same occurrence generated twice | One record; edits beat generated cells |
| Occurrence deleted or edited, then generated elsewhere | Stays deleted or edited |
| Template fields changed between two devices' generations | One record; the greater ciphertext wins per cell |
| Rule changed on one device, older rule generating on another | The older rule's untouched occurrences from the new `start` on are hidden |
| Two untouched upcoming occurrences | The earlier shows; the later is hidden until the earlier is due |
| Same transaction converted on two devices | One template; its fields and the transaction's merge as usual |
| Template deleted | Untouched occurrences that are upcoming or from an older rule are deleted with it; the rest stay as ordinary transactions |
| Envelope reordered vs. regrouped | Both survive: it sorts by its key in the new group |
| Equal order keys | Record ID |
| Envelope, group or payee deleted while linked elsewhere | Link reads as null: uncategorized, ungrouped, no payee; a move's side counts as To Be Budgeted |
| Account deleted while it has transactions | They're hidden and counted nowhere; clients warn |
| Same payee created on two devices | Two payees; merging is a UI action |
| Import names added to one payee on two devices | Greater wins |
| To Be Budgeted below zero after concurrent moves | Allowed; shown as a warning |
| Two ledger keys created at once | Both valid; writers use the greater |
| Wrap from an unverified person | Ignored until verified |
| Member removed | New key for later writes; they keep what they could read |
| Two devices write a new `identity` | Greater wins; the other device enrolls into it before showing its recovery key |
| Value under an unknown key | Read as the default until the key arrives |
| Older client, newer `schema` | Read-only until updated |
| Clock more than 5 minutes ahead | Request refused; client re-stamps and re-encrypts, order kept |
| Database restored | Clients push everything and register their ledgers; same merge |
