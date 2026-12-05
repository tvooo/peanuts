import {
  Archive,
  ArchiveRestore,
  CalendarPlus,
  CheckCheck,
  Circle,
  FileDown,
  ListChecks,
  Pencil,
  Plus,
  SquareX,
  Trash2,
} from "lucide-react";
import { runInAction } from "mobx";
import type { Command } from "@/app/commands";
import { notify } from "@/app/toast";
import type { Account } from "@/models/Account";
import type { Ledger } from "@/models/Ledger";
import { Transaction } from "@/models/Transaction";
import { describeEntries, type Entry, setCleared, statusInAccount } from "./entryActions";

export interface AccountCommandContext {
  ledger: Ledger;
  account: Account;
  /** What the commands act on: the selection, or the row right-clicked or focused */
  targets: Entry[];
  /** A row is open for editing: row commands wait until it is saved or cancelled */
  editing: boolean;
  hasSelection: boolean;
  edit: (entry: Entry) => void;
  remove: (entries: Entry[]) => void;
  createRecurring: (transaction: Transaction) => void;
  newTransaction: () => void;
  importStatement: () => void;
  selectAll: () => void;
  clearSelection: () => void;
}

/** The commands of an account page, for its context menu, shortcuts and the palette */
export function accountCommands(ctx: AccountCommandContext): Command[] {
  const { ledger, account, targets } = ctx;
  const commands: Command[] = [];
  const target = targets.length === 1 ? targets[0]! : null;

  if (!ctx.editing && target) {
    commands.push({
      id: "edit",
      label: "Edit",
      group: "edit",
      icon: Pencil,
      keys: ["e", "enter"],
      run: () => ctx.edit(target),
    });
  }

  if (!ctx.editing && targets.length > 0) {
    const allCleared = targets.every((t) => statusInAccount(t, account) === "cleared");
    commands.push({
      id: "toggle-cleared",
      label: allCleared ? "Mark uncleared" : "Mark cleared",
      group: "status",
      icon: allCleared ? Circle : CheckCheck,
      keys: ["c"],
      run: () => {
        const undo = setCleared(ledger, account, targets, !allCleared);
        if (targets.length > 1) {
          notify(
            `Marked ${describeEntries(targets)} ${allCleared ? "uncleared" : "cleared"}`,
            undo
          );
        }
      },
    });
  }

  if (!ctx.editing && target instanceof Transaction) {
    commands.push({
      id: "create-recurring",
      label: "Create recurring template",
      group: "create",
      icon: CalendarPlus,
      run: () => ctx.createRecurring(target),
    });
  }

  commands.push(
    {
      id: "new-transaction",
      label: "New transaction",
      group: "create",
      icon: Plus,
      keys: ["n"],
      run: ctx.newTransaction,
    },
    {
      id: "import-statement",
      label: "Import statement…",
      group: "create",
      icon: FileDown,
      run: ctx.importStatement,
    },
    {
      id: "select-all",
      label: "Select all",
      group: "select",
      icon: ListChecks,
      keys: ["mod+a"],
      run: ctx.selectAll,
    }
  );

  if (ctx.hasSelection) {
    commands.push({
      id: "clear-selection",
      label: "Clear selection",
      group: "select",
      icon: SquareX,
      keys: ["escape"],
      run: ctx.clearSelection,
    });
  }

  if (!ctx.editing && targets.length > 0) {
    commands.push({
      id: "delete",
      label: targets.length > 1 ? `Delete ${describeEntries(targets)}` : "Delete",
      group: "delete",
      icon: Trash2,
      keys: ["delete", "backspace"],
      destructive: true,
      run: () => ctx.remove(targets),
    });
  }

  commands.push({
    id: "toggle-archived",
    label: account.archived ? "Unarchive account" : "Archive account",
    group: "app",
    icon: account.archived ? ArchiveRestore : Archive,
    run: () => toggleArchived(ledger, account),
  });

  return commands;
}

/** Archives or unarchives an account, offering to undo it */
export function toggleArchived(ledger: Ledger, account: Account) {
  const archived = account.archived;
  const set = (value: boolean) =>
    runInAction(() => {
      account.archived = value;
      ledger.incrementVersion();
    });
  set(!archived);
  notify(`${archived ? "Unarchived" : "Archived"} ${account.name}`, () => set(archived));
}
