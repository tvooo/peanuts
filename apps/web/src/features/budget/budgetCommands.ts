import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Pencil,
  Plus,
  Star,
  StarOff,
  Trash2,
} from "lucide-react";
import type { Command } from "@/app/commands";
import { notify } from "@/app/toast";
import type { Budget, BudgetCategory } from "@/models/Budget";
import type { Ledger } from "@/models/Ledger";

export interface EnvelopeCommandContext {
  editAssigned: () => void;
  moveMoney: () => void;
  /** Absent where it can't move that way */
  moveUp?: () => void;
  moveDown?: () => void;
}

/** The commands of an envelope, for the budget's context menu, shortcuts and the palette */
export function envelopeCommands(budget: Budget, ctx: EnvelopeCommandContext): Command[] {
  const commands: Command[] = [
    {
      id: "edit-assigned",
      label: "Edit budgeted",
      group: "edit",
      icon: Pencil,
      keys: ["e", "enter"],
      run: ctx.editAssigned,
    },
    {
      id: "move-money",
      label: "Move money…",
      group: "edit",
      icon: ArrowLeftRight,
      keys: ["m"],
      run: ctx.moveMoney,
    },
  ];
  if (ctx.moveUp)
    commands.push({
      id: "move-up",
      label: "Move up",
      group: "edit",
      icon: ArrowUp,
      keys: ["alt+arrowup"],
      run: ctx.moveUp,
    });
  if (ctx.moveDown)
    commands.push({
      id: "move-down",
      label: "Move down",
      group: "edit",
      icon: ArrowDown,
      keys: ["alt+arrowdown"],
      run: ctx.moveDown,
    });
  commands.push(
    {
      id: "toggle-favorite",
      label: budget.isFavorited ? "Remove from favorites" : "Add to favorites",
      group: "status",
      icon: budget.isFavorited ? StarOff : Star,
      keys: ["f"],
      run: () => budget.setIsFavorited(!budget.isFavorited),
    },
    {
      id: "toggle-archived",
      label: budget.isArchived ? "Unarchive envelope" : "Archive envelope",
      group: "status",
      icon: budget.isArchived ? ArchiveRestore : Archive,
      run: () => {
        const archived = budget.isArchived;
        budget.setIsArchived(!archived);
        notify(`${archived ? "Unarchived" : "Archived"} ${budget.name}`, () =>
          budget.setIsArchived(archived)
        );
      },
    }
  );
  return commands;
}

export interface GroupCommandContext {
  collapsed: boolean;
  rename: () => void;
  newEnvelope: () => void;
  toggleCollapsed?: () => void;
  /** Absent where it can't move that way */
  moveUp?: () => void;
  moveDown?: () => void;
}

/** The commands of a group, for its context menu */
export function groupCommands(
  ledger: Ledger,
  category: BudgetCategory,
  ctx: GroupCommandContext
): Command[] {
  const commands: Command[] = [
    { id: "rename-group", label: "Rename group", group: "edit", icon: Pencil, run: ctx.rename },
  ];
  if (ctx.moveUp)
    commands.push({
      id: "move-group-up",
      label: "Move group up",
      group: "edit",
      icon: ArrowUp,
      run: ctx.moveUp,
    });
  if (ctx.moveDown)
    commands.push({
      id: "move-group-down",
      label: "Move group down",
      group: "edit",
      icon: ArrowDown,
      run: ctx.moveDown,
    });
  if (ctx.toggleCollapsed)
    commands.push({
      id: "toggle-collapsed",
      label: ctx.collapsed ? "Expand group" : "Collapse group",
      group: "status",
      icon: ctx.collapsed ? ChevronsUpDown : ChevronsDownUp,
      run: ctx.toggleCollapsed,
    });
  commands.push(
    {
      id: "new-envelope-in-group",
      label: `New envelope in ${category.name}`,
      group: "create",
      icon: Plus,
      run: ctx.newEnvelope,
    },
    {
      id: "delete-group",
      label: "Delete group",
      group: "delete",
      icon: Trash2,
      destructive: true,
      run: () => deleteGroup(ledger, category),
    }
  );
  return commands;
}

/** Deletes a group, offering to undo it: its envelopes show ungrouped meanwhile */
export function deleteGroup(ledger: Ledger, category: BudgetCategory) {
  ledger.removeBudgetCategory(category);
  notify(`Deleted ${category.name}`, () => ledger.restoreBudgetCategory(category));
}
