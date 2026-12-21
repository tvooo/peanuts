import { ArrowLeftRight, Eye, EyeOff, Landmark, Undo2, X } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { navItems } from "@/components/Sidebar";
import {
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Command as CommandMenu,
  CommandShortcut,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { isTypingTarget, keyLabel, matches } from "@/lib/keys";
import { useLedger } from "@/utils/useLedger";
import {
  type Command,
  GROUPS,
  type CommandGroup as Group,
  useRegisteredCommands,
} from "./commands";
import { HIDE_AMOUNTS_KEYS, setAmountsHidden, useAmountsHidden } from "./hideAmounts";
import { currentToast, dismissToast, undoLast } from "./toast";

const GROUP_LABELS: Record<Group, string> = {
  edit: "Edit",
  status: "Status",
  create: "Create",
  select: "Selection",
  delete: "Delete",
  go: "Go to",
  app: "App",
};

/** Commands of the whole app: undo, hiding amounts, navigation */
function useAppCommands(): Command[] {
  const { ledger } = useLedger();
  const navigate = useNavigate();
  const hidden = useAmountsHidden();
  const commands: Command[] = [];
  if (currentToast.get()?.undo) {
    commands.push({
      id: "undo",
      label: "Undo",
      group: "app",
      icon: Undo2,
      keys: ["mod+z"],
      run: undoLast,
    });
  }
  if (!ledger) return commands;
  commands.push({
    id: "hide-amounts",
    label: hidden ? "Show amounts" : "Hide amounts",
    group: "app",
    icon: hidden ? Eye : EyeOff,
    keys: HIDE_AMOUNTS_KEYS,
    run: () => setAmountsHidden(!hidden),
  });
  commands.push({
    id: "go-ledgers",
    label: "All ledgers",
    group: "go",
    icon: ArrowLeftRight,
    run: () => navigate("/"),
  });
  for (const item of navItems) {
    commands.push({
      id: `go-${item.url}`,
      label: item.title,
      group: "go",
      icon: item.icon,
      run: () => navigate(item.url),
    });
  }
  for (const account of ledger.accounts.filter((a) => !a.archived)) {
    commands.push({
      id: `go-account-${account.id}`,
      label: account.name,
      group: "go",
      icon: Landmark,
      run: () => navigate(`/ledger/${account.name}`),
    });
  }
  return commands;
}

/** Runs shortcuts and hosts the ⌘K palette and the toast, for the commands pages offer */
export const CommandHost = observer(function CommandHost() {
  const pageCommands = useRegisteredCommands();
  const appCommands = useAppCommands();
  const [paletteOpen, setPaletteOpen] = useState(false);

  const allCommands = useRef<() => Command[]>(() => []);
  allCommands.current = () => [...pageCommands(), ...appCommands];

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (matches("mod+k", e)) {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      const typing = isTypingTarget(e.target);
      // Enter and Space press a focused button or link
      if (
        (e.key === "Enter" || e.key === " ") &&
        (e.target as HTMLElement).closest?.("button, a")
      ) {
        return;
      }
      const command = allCommands
        .current()
        .find((c) => (!typing || c.inFields) && c.keys?.some((key) => matches(key, e)));
      if (!command) return;
      e.preventDefault();
      command.run();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const commands = paletteOpen ? allCommands.current().filter((c) => !c.hidden) : [];

  return (
    <>
      <Dialog open={paletteOpen} onOpenChange={setPaletteOpen}>
        <DialogContent
          className="overflow-hidden p-0"
          // A command may focus something (e.g. Edit); closing must not take focus back
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <DialogTitle className="sr-only">Commands</DialogTitle>
          <CommandMenu loop>
            <CommandInput placeholder="Type a command or an account…" />
            <CommandList>
              <CommandEmpty>No matching commands.</CommandEmpty>
              {GROUPS.map((group) => {
                const items = commands.filter((c) => c.group === group);
                if (items.length === 0) return null;
                return (
                  <CommandGroup key={group} heading={GROUP_LABELS[group]}>
                    {items.map((command) => (
                      <CommandItem
                        key={command.id}
                        value={`${command.label} ${command.id}`}
                        className={command.destructive ? "text-negative-ink" : undefined}
                        onSelect={() => {
                          setPaletteOpen(false);
                          command.run();
                        }}
                      >
                        {command.icon && <command.icon size={16} />}
                        <span>{command.label}</span>
                        {command.keys?.[0] && (
                          <CommandShortcut>{keyLabel(command.keys[0])}</CommandShortcut>
                        )}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                );
              })}
            </CommandList>
          </CommandMenu>
        </DialogContent>
      </Dialog>
      <ToastView />
    </>
  );
});

const ToastView = observer(function ToastView() {
  const toast = currentToast.get();
  if (!toast) return null;
  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-xl bg-ink py-2 pr-2 pl-4 text-sm text-surface shadow-float"
    >
      {toast.text}
      {toast.undo && (
        <button
          type="button"
          className="rounded-md px-2 py-0.5 font-semibold text-selection-soft hover:bg-surface/10"
          onClick={undoLast}
        >
          Undo <span className="text-ink-faint">{keyLabel("mod+z")}</span>
        </button>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        className="rounded-md p-1 text-ink-faint hover:bg-surface/10 hover:text-surface"
        onClick={dismissToast}
      >
        <X size={14} />
      </button>
    </div>
  );
});
