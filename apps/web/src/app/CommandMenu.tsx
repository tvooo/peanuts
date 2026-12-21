import { Fragment } from "react";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";
import { keyLabel } from "@/lib/keys";
import { cn } from "@/lib/utils";
import { type Command, GROUPS } from "./commands";

/** A context menu of commands, by group; nothing when none applies */
export function CommandMenuContent({ commands }: { commands: Command[] }) {
  const groups = GROUPS.map((group) =>
    commands.filter((c) => c.group === group && !c.hidden)
  ).filter((group) => group.length > 0);
  if (groups.length === 0) return null;
  return (
    // A command may focus something (e.g. a name to edit); closing must not take focus back
    <ContextMenuContent className="min-w-56" onCloseAutoFocus={(e) => e.preventDefault()}>
      {groups.map((group, i) => (
        <Fragment key={group[0]!.id}>
          {i > 0 && <ContextMenuSeparator />}
          {group.map((command) => (
            <ContextMenuItem
              key={command.id}
              className={cn(command.destructive && "text-negative-ink focus:text-negative-ink")}
              onSelect={command.run}
            >
              {command.icon && <command.icon />}
              <span className="flex-1 pr-6">{command.label}</span>
              {command.keys?.[0] && (
                <span className="text-ink-muted text-xs">{keyLabel(command.keys[0])}</span>
              )}
            </ContextMenuItem>
          ))}
        </Fragment>
      ))}
    </ContextMenuContent>
  );
}
