# Commands

Everything the user can do to rows is a command (`apps/web/src/app/commands.tsx`): a label, an icon, a group, shortcuts and a `run`. Commands are built for their targets, so they only exist when they apply. One list feeds three places:

- **⌘K palette** (`CommandHost`): the page's commands plus app-wide ones (Undo, go to a page, an account or all ledgers).
- **Context menu** of the account table: right-clicking a selected row acts on the selection, any other row on just that row, empty space on the selection. In the budget, right-clicking an envelope or a group acts on it.
- **Shortcuts**, ignored while typing in a field, a menu or a dialog. Without a selection, row commands act on the focused row.

## Anywhere in a ledger

| Keys | Command |
| --- | --- |
| ⇧H | Hide or show amounts |

Hidden amounts are blurred, and kept hidden on this device until shown again. The eye in the sidebar's footer does the same.

## Account page

| Keys | Command |
| --- | --- |
| ↑ ↓ / J K | Move the focus |
| ⇧↑ ⇧↓ | Extend the selection |
| X, Space | Select or deselect the focused row |
| E, ↵ | Edit |
| C | Mark cleared / uncleared |
| ⌦ ⌫ | Delete |
| N | New transaction |
| ⌘A | Select all shown rows |
| Esc | Clear the selection, then the focus |
| ⌘Z | Undo the last delete, status change or archive |

Deleting, changing status of several rows, archiving and converting a split to a transfer show a toast with Undo instead of asking first.

## Budget page

| Keys | Command |
| --- | --- |
| ↑ ↓ / J K | Select the next or previous envelope |
| E, ↵ | Edit what the envelope has budgeted |
| M | Move money |
| ⌥↑ ⌥↓ | Move the envelope up or down; past a group's end, into the next |
| F | Add to or remove from favorites |
| N, ⇧N | New envelope, new group |
| ← → | Previous or next month |
| T | This month |
| Esc | Close the envelope |

A group's context menu renames, moves, collapses or deletes it, or adds an envelope to it. Groups are dragged by their row; while one is dragged, every group shows collapsed. Archiving an envelope and deleting a group show a toast with Undo.
