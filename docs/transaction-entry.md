# Transaction entry

How the fields of a transaction form behave: in the account table (transaction, split and transfer rows), the import dialog and the recurring template dialog. Modelled on nYNAB: tab through, type, never reach for Enter or the mouse.

## Fields

Every field is a text input in tab order. Focusing a field selects its text, so typing replaces it.

**Date.** Focus opens a calendar. Arrow keys move the date (←/→ a day, ↑/↓ a week, PageUp/PageDown a month). Typing accepts `24.12.2026`, `24.12.26`, `24.12.` and `24.12`. The date is taken on Tab, Enter or blur; text that isn't a date reverts.

**Payee, category.** Focus opens the full list with the current value highlighted. Typing filters it, ranked by exact match, then prefix, then word prefix, then substring; every typed word must match. Arrow keys highlight an entry. Leaving the field (Tab, Enter, blur, click) takes:

- the highlighted entry, if you moved with the arrows or the text matches an entry exactly (case and surrounding spaces ignored),
- otherwise the typed text as a new payee or category, shown as `(new)`,
- nothing, if the text is empty.

`AUTO_HIGHLIGHT_FIRST_MATCH` in `Combobox.tsx` switches to highlighting the best match while typing, so Tab takes it instead of creating a new entry.

Choosing a payee fills in its last category if the category is empty. Choosing an account turns the transaction into a transfer; choosing "Split" splits it. Both happen when the field is left, not while highlighting. The row stays open as the transfer, with the account field focused, so Tab carries on from there; Escape then closes it without discarding it. The other way round, choosing a payee in a transfer's account field turns it into a transaction with that payee.

**Note.** Plain text.

**Out, In.** Amounts are evaluated on Tab, Enter or blur and accept arithmetic: `12,50+3`, `3*4,20`, `(10+5)/3`. A negative result moves to the other column. Clearing the field that holds the amount sets it to zero.

## Keys

- **Enter** closes an open list or calendar and takes its value. With none open, it saves the row.
- **Escape** in a field changed since entering it reverts the field. Otherwise it cancels the row; a new row is discarded.
- **Tab / Shift+Tab** move between fields and take the value.

## Saving

Only the date is required. Rows without payee or category are highlighted in the table. Transactions in a tracking account have no category: it would have no effect on the budget. Their category field, the split option and the payee's remembered category are left out, and they never count as uncategorized. Transfers between a tracking and a budget account still take one. New payees and categories are created when the row is saved, reusing an existing one of the same name; new categories have no category group.

Saving a new row opens the next new row with the same date. "New transaction" scrolls to the new row and shows it even when the filter would hide it. While a changed row is open, it stays open: clicking another row does nothing, and "New transaction" scrolls back to it.
