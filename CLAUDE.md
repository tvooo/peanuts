# CLAUDE.md

## Project Overview

Peanuts is a personal finance web app for envelope budgeting. Ledgers are kept encrypted in IndexedDB, and synced end to end encrypted through a small Go server (`docs/sync.md`).

**Tech Stack:** React 18 + TypeScript + Vite + MobX + React Router 7 + Radix UI + Tailwind CSS

## Commands

```bash
npm run dev        # Dev server on port 4434
npm run build      # Production build
npm start          # Preview production build
npm test           # Vitest
npm run typecheck
npm run lint       # Biome
npm run server     # Sync server on 127.0.0.1:8090 (server/dev.db); `npm run dev` proxies to it
npm run server:cli -- people add Tim   # Its other commands, e.g. `codes Tim` for a pairing code
npm run test:server   # Go tests
npm run test:devices  # The server binary with several Node clients
```

The server needs Go (`mise.toml`).

## Layout

npm workspaces; root scripts run the web app.

- `apps/web`: the web app (`@peanuts/web`)
- `apps/ios`: the iOS app, read-only, with its Swift core (see its README)
- `packages/sync`: end-to-end encrypted cell sync (`@peanuts/sync`), as specified in `docs/sync.md`
- `server/`: the sync server and its CLI (Go)
- `deploy/`: Ansible playbook for the server and web app (see its README)
- `vectors/`: language-neutral test cases for `docs/sync.md`
- `samples/`: made-up ledgers from `scripts/sample-ledgers.ts`, used by tests
- `scripts/`: data tools (YNAB import, anonymizing, samples)
- `docs/`: specs

## Architecture

### MobX State Management

Models in `apps/web/src/models/` extend `Model` base class with MobX decorators (`@observable`, `@action`, `@computed`).

**Ledger** (`apps/web/src/models/Ledger.ts`) is the root container: a view over a ledger's cells (`docs/sync.md` §9). Write through it (`add`, `change`, `remove`, `act` for one action), never by assigning to a live model. Access via `useLedger()` hook. Components must use `observer()` from `mobx-react-lite`.

**Key Models:**
- **Account**: `type` ("budget" | "tracking"), `archived` flag. Tracking accounts excluded from budget calculations.
- **Transaction** / **TransactionPosting**: Transactions with line items allocating to budgets/payees
- **Budget** / **Move**: Envelopes, and money moved between them for a month ("To Be Budgeted" is one)
- **Transfer**: Inter-account movements (processed in App.tsx)

### Storage

`app/device.ts` opens one `@peanuts/sync` client over IndexedDB for all ledgers, shared with other tabs. `App.tsx` shows one ledger, provided via `LedgerContext`. Ledger files are imported and exported on the open page (`models/ledgerFile.ts`).

`app/sync.ts` syncs the device and holds pairing, the recovery key and enrolling for the UI (`features/sync/`); `models/identity.ts` has the identity steps the device tests share.

### Routes (`apps/web/src/App.tsx`)

`/` OpenPage (the ledgers) | `/budget` BudgetPage | `/ledger/:accountName` AccountPage | `/subscriptions` | `/payees`

### Components

- **Pages** (`apps/web/src/pages/`): Route components with `observer()` + `useLedger()`
- **Features** (`apps/web/src/features/`): Domain components (BudgetTable, TransactionsTable, modals)
- **UI** (`apps/web/src/components/ui/`): Radix UI wrappers with Tailwind. Colours, type, components and layouts follow `docs/design-system.md`
- **Combobox**: cmdk-based filterable select with keyboard nav

### Formatting (`apps/web/src/utils/formatting.ts`)

All amounts stored in **cents**. `formatCurrency(12345)` → `"123,45 €"`

## Config Notes

- Path alias: `@` → `apps/web/src/`
- MobX decorators require Babel plugins configured in `vite.config.ts`
