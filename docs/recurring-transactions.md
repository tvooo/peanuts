# Recurring transactions

A template's rule, and how its occurrences are generated, shown, converted and deleted, are in
[sync.md §9.5](./sync.md#95-repeats).

- `apps/web/src/models/repeats.ts`: rules and their dates, which occurrences are hidden,
  generation (`generateOccurrences`, the client's `generate`), and conversion from and to RRULEs.
- `RecurringTemplate`: a template's fields, its next date and its description.
- `Ledger`: `convertToTemplate`, `deleteTemplate`, `hiddenOccurrences`, and `generate`, which
  runs after a template is written.
- `app/device.ts` generates at launch, and `App.tsx` when the date changes.
