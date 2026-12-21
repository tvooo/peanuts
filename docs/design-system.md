# Design system

Friendly and soft, but calm: most of the screen is neutral, and colour only carries meaning. Tokens live in `apps/web/src/globals.css` (Tailwind's own palette is removed, so only these exist); components in `apps/web/src/components/ui/`, page structure in `apps/web/src/components/Page.tsx`.

## Colour

Neutrals:

| Token | Value | Use |
| --- | --- | --- |
| `ground` | `#F7F6F2` | Page background, sidebar |
| `surface` | `#FFFFFF` | Page content, tables, dialogs, popovers |
| `subtle` | `#F3F1EC` | Hover, highlighted menu item, group rows |
| `line` | `#E7E5DF` | Borders, dividers |
| `line-strong` | `#D9D6CE` | Borders of buttons and fields |
| `ink-faint` | `#A3A7AD` | Placeholders, future rows, empty amounts |
| `ink-muted` | `#676C73` | Labels, meta text |
| `ink` | `#23262B` | Text |

Each meaning has a pastel fill, a strong tone and a deep text colour:

| Meaning | Fill | Tone | Text | Use |
| --- | --- | --- | --- | --- |
| `positive` (green) | `#D5F2E1` | `#2F9E66` | `#16603C` | Primary and affirmative actions, inflow, cleared |
| `negative` (red) | `#FBDADA` | `#D9473F` | `#9B2620` | Destructive actions, overspent, negative amounts |
| `selection` (cornflower) | `#E1EBFB` | `#3E78D6` | `#1D4E9E` | Selected rows, keyboard cursor, focus, rows being edited, active filters |
| `issue` (amber) | `#FCEBCB` | `#E89B1C` | `#8A5300` | Anything needing attention: missing category, invalid input |

Utilities: `bg-positive-soft`, `bg-positive`, `text-positive-ink`, and so on. Text on a fill uses that meaning's text colour.

## Type

Figtree (`@fontsource-variable/figtree`), one family. Amounts use tabular figures, not a monospace font, through `currencyClass` or `<Currency>`, which also blur them while amounts are hidden.

| Role | Size / weight |
| --- | --- |
| Page title | 28 / 700, tracking −0.02em |
| Section | 18 / 600 |
| Body, table | 14 / 400 |
| Label | 12 / 600, uppercase, tracking 0.04em, `ink-muted` |

## Shape and depth

- Radius: `rounded-lg` 10 for buttons and fields, `rounded-md` 8 for small buttons, `rounded-sm` 7 for fields in tables, `rounded-xl` 16 for popovers, `rounded-2xl` 18 for dialogs. Badges are fully round; buttons never are.
- Shadow: none on anything that sits on the page; `shadow-float` for anything floating (popover, menu, dialog, toast).
- Focus: 2 px ring in the selection tone.

## Buttons

| Variant | Look | Use |
| --- | --- | --- |
| `secondary` (default) | White, `line-strong` border | Almost everything |
| `primary` | Green fill, green text | The one action a view exists for, and confirming dialogs; at most one per view |
| `destructive` | Red fill, red text | Actions that lose data |
| `ghost` | No fill | Icon toolbars, dismissals |

Sizes: `md` 36 px, `sm` 28 px, `icon` and `icon-sm`. `pressed` makes a toggle (filters, day pickers), shown in the selection colour. Anything that looks like a button is a `Button`; plain `<button>`s are for clickable cells, list rows and popover triggers.

## Fields

- **Forms**: 36 px, `line-strong` border, label above. Focus: selection-tone border and halo. Problem: `issue` border, message below in `issue` text.
- **Inside tables**: 28 px, white with a `line` hairline instead of a border; focus is a 2 px selection ring. The rows being edited get a light selection fill and a selection border above and below.

`Input`, `NativeSelect`, `AmountInput`, `DatePicker` and `Combobox` take the form style, or the table style inside `<CellFields value>` (`components/fields.ts`). Small fields in the toolbar add `toolbarFieldClass`.

In forms, `Field` (`components/Field.tsx`) puts the label above the control and a hint below; `group` labels a row of buttons or radios. `FieldSection` titles a group of fields with an uppercase label. A choice of a few options with explanations is a `ChoiceGroup` of radio tiles, selected in the selection tone.

## Dialogs

`DialogHeader` (title, optional one-line description), `DialogBody` (the fields, scrolls when tall), `DialogFooter` (tinted `ground/50`, a top `line`). The footer holds Cancel and the action on the right, the action named for what it does ("Create envelope", not "Confirm"); a destructive action sits on the left. Forms submit on Enter. The panel beside the budget table follows the same structure.

## Tables

| Row state | Style |
| --- | --- |
| Hover | `subtle` |
| Selected | `selection` fill |
| Keyboard cursor | Inset 2 px ring in the selection tone |
| Issue | `issue` fill |
| Future | `ink-faint` text |

Amounts are coloured only where the sign matters. Group rows (budget groups, recurring frequencies) are tinted like the column header, with the name in 14/600 and the group's totals in muted 14/600 under the amount columns. Budget groups collapse with the chevron in the first column or a click on the row.

Rows that can be dragged (envelopes) show a 2 px selection line where they would land, and a group row they would drop into gets the selection fill. The drag preview is the row's name in a small bordered label, not the whole row.

## Popovers

One container for popovers, menus, the combobox list, the context menu and the command palette: `floatingClass` in `ui/popover.tsx`. Forms get 16 px padding, an optional 14/600 title and actions bottom-right; lists get 6 px padding and `menuItemClass` items. The keyboard-highlighted item uses the selection fill and text; hover alone is `subtle`, so the two never look alike.

## Badges and filters

- `Badge`: pill, 12/600, `tone` neutral, positive, negative or issue.
- Filters (`FilterBar`) are `sm` toggle buttons next to the search field.

## Page layout

`PageLayout` fills the window: the sidebar on `ground`, the page next to it, divided by a `line` border. Sidebar items are `ink`; the active one sits on `surface` with a `line` ring.

Every page uses one layout: the page is `surface`, full width and height. `PageHeader` has the title, with badges or period navigation beside it, page actions on the right, and `Figure`s below. Then `PageToolbar` with the filters, then the content. Tables span the full width, without a card or max-width, and indent their outer columns to line up with the header (`pl-8`, `pr-6`). Their column header row is tinted like the toolbar (`ground/50`).

The dashboard has the same header and figures, then sections of plain lists (uppercase section title, rows divided by `line`, hover `subtle`) instead of cards. Only the open page, which has no sidebar, is a centred panel on `ground`.
