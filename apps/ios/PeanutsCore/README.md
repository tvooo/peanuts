# PeanutsCore

Swift core of the iOS client: cells, clock, SQLite store, sync, encryption, ledger keys, pairing and enrolling per `docs/sync.md`. No dependencies beyond the system (SQLite3, CryptoKit, Security, URLSession).

`Peanuts` (`@MainActor @Observable`) is the entry point. `LedgerKeys` follows `LedgerKeys` in `packages/sync/src/keys.ts`. Storage holds wire values; the replica also holds their plaintext.

`LedgerModel` reads a ledger's records (§9.2) and computes what `Ledger` in `apps/web/src/models/Ledger.ts` does: occurrences hidden by §9.5, balances, each month's assigned, activity and available, To Be Budgeted, and registers. `Peanuts.model(_:)` rebuilds it when a cell changes or the day does.

The core writes nothing but what pairing and enrolling need: `identity` `null` on the enrollment it used. It never wraps keys, approves, verifies, edits ledgers or generates occurrences.

## Tests

```
swift test --package-path apps/ios/PeanutsCore
node --import tsx scripts/ios-crypto-fixture.ts        # regenerates Tests/PeanutsCoreTests/crypto.json
npm run ios:golden                                     # regenerates Tests/PeanutsCoreTests/golden/
```

`Vectors` runs every case in `vectors/` except the Go server's `server` kind. `LedgerTests` compares `LedgerModel` with the figures `apps/web/test/ios-golden.ts` wrote from the web's `Ledger`: for each sample, an edge case (deleted links, orphans, odd values, both hiding rules) and `anon-budget.json` where it's checked out; its `golden/anon.json` stays out of git, and the test is skipped without it. `CryptoTests` opens values that `packages/sync` made. `RealServer` runs only from `npm run test:ios`, which sets `PEANUTS_E2E` to data the TS client wrote; `PEANUTS_SWIFT_TEST` replaces `swift test --package-path apps/ios/PeanutsCore` there.
