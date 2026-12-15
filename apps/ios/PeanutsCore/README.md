# PeanutsCore

Swift core of the iOS client: cells, clock, SQLite store, sync, encryption, ledger keys, pairing and enrolling per `docs/sync.md`. No dependencies beyond the system (SQLite3, CryptoKit, Security, URLSession).

`Peanuts` (`@MainActor @Observable`) is the entry point. `LedgerKeys` follows `LedgerKeys` in `packages/sync/src/keys.ts`. Storage holds wire values; the replica also holds their plaintext.

The core writes nothing but what pairing and enrolling need: `identity` `null` on the enrollment it used. It never wraps keys, approves, verifies or edits ledgers.

## Tests

```
swift test --package-path apps/ios/PeanutsCore
node --import tsx scripts/ios-crypto-fixture.ts        # regenerates Tests/PeanutsCoreTests/crypto.json
```

`Vectors` runs every case in `vectors/` except the Go server's `server` kind. `CryptoTests` opens values that `packages/sync` made. `RealServer` runs only from `npm run test:ios`, which sets `PEANUTS_E2E` to data the TS client wrote; `PEANUTS_SWIFT_TEST` replaces `swift test --package-path apps/ios/PeanutsCore` there.
