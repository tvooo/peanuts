import type { LucideIcon } from "lucide-react";
import { createContext, useContext, useEffect, useId, useState } from "react";

/** Commands of a group are listed together, groups in this order */
export const GROUPS = ["edit", "status", "create", "select", "delete", "go", "app"] as const;
export type CommandGroup = (typeof GROUPS)[number];

/**
 * Something the user can do: from the ⌘K palette, a context menu, or a shortcut. Commands are
 * built for their target (the selection, a right-clicked row), so they only exist when they apply.
 */
export interface Command {
  id: string;
  label: string;
  group: CommandGroup;
  icon?: LucideIcon;
  /** Shortcuts, as in `matches`; the first is shown */
  keys?: string[];
  /** Its shortcuts also work while typing in a field */
  inFields?: boolean;
  destructive?: boolean;
  /** Only a shortcut: not listed in the palette or menus */
  hidden?: boolean;
  run: () => void;
}

type Registry = Map<string, Command[]>;

const RegistryContext = createContext<Registry | null>(null);

export function CommandRegistry({ children }: { children: React.ReactNode }) {
  const [registry] = useState<Registry>(() => new Map());
  return <RegistryContext.Provider value={registry}>{children}</RegistryContext.Provider>;
}

/** Offers `commands` while the calling component is mounted; pass them anew on every render */
export function useCommands(commands: Command[]) {
  const registry = useContext(RegistryContext);
  const id = useId();
  // Kept current on every render, so shortcuts and the palette never act on stale targets
  registry?.set(id, commands);
  useEffect(() => () => void registry?.delete(id), [registry, id]);
}

/** Reads the commands the mounted pages offer */
export function useRegisteredCommands(): () => Command[] {
  const registry = useContext(RegistryContext);
  return () => [...(registry?.values() ?? [])].flat();
}
