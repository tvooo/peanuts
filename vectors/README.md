# Vectors

Language-neutral test cases for `docs/sync.md`. Each file is `{"cases":[…]}`. A case has an `id` (unique in its file), a `kind`, inputs, `expect`, and, if it covers conflict rows of `docs/sync.md` §10, `rows` with their exact names.

- **Cell:** `{space, record, field, value, hlc}`. `value` is the raw text. Input cells merge to the same state in any order.
- Cases run without encryption: `value` is what the cell holds. Records, fields and values are opaque to the layers these files test, so their names don't matter.
- **Cell results** are compared as sets, except `push` (exact order).
- A "clock" `[m, c]` is ms and counter.

| File | Kind | Inputs → `expect` | For |
|---|---|---|---|
| clock | `tick`, `observe` | `last` with `wall` and `node`, or `hlc` → new clock | clients |
| | `offset` | `device`, `server` → offset | clients |
| | `hlcValid`, `compare` | → bool; −1, 0, 1 | all |
| merge | `merge` | `cells` → merged `cells` | all |
| order | `between`, `keyValid` | keys → key; `key` → bool | clients |
| ids | `id` | `prefix`, `input` → derived ID | clients |
| clock-ahead | `clockAhead` | `local`, `outbox` keys `[space, record, field]`, `pulled` from cursor 0, at `serverTime` → `local`, `last`, `push` | clients |
| sync | `server` | `server` state, then `requests` in order → `status` and `body`. `seq` is the highest issued. Space `name` and `personal` are omitted | Go |
| | `databaseChanged` | `local` → `cursors`, `outbox` | clients |

## Conflict rows

| Row | Cases |
|---|---|
| Different fields | `merge#different-fields` |
| Same field, including notes | `merge#same-field` |
| Same cell, same clock | `merge#same-clock`, `merge#same-clock-utf8`, `sync#tie-and-older` |
| Retry of a pushed cell | `sync#retry` |
| Clock more than 5 minutes ahead | `clock-ahead#order-kept`, `clock-ahead#beats-pulled`, `clock-ahead#own-slightly-ahead-taken`, `clock-ahead#foreign-and-past-kept`, `clock-ahead#foreign-far-ahead-taken`, `sync#clock-limit` |
| Database restored | `sync#restored`, `sync#cursor-ahead`, `sync#client-database-changed` |
