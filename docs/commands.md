# Commands

Everything the user can do to rows is a command (`apps/web/src/app/commands.tsx`): a label, an icon, a group, shortcuts and a `run`. Commands are built for their targets, so they only exist when they apply. One list feeds three places:

- **⌘K palette** (`CommandHost`): the page's commands plus app-wide ones (Save, Undo, go to a page or account).
- **Context menu** of the account table: right-clicking a selected row acts on the selection, any other row on just that row, empty space on the selection.
- **Shortcuts**, ignored while typing in a field, a menu or a dialog. Without a selection, row commands act on the focused row.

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
| ⌘S | Save |
| ⌘Z | Undo the last delete, status change or archive |

Deleting, changing status of several rows, archiving and converting a split to a transfer show a toast with Undo instead of asking first.
