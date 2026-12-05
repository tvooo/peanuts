import { action, observable } from "mobx";

export interface Toast {
  id: number;
  text: string;
  undo?: () => void;
}

/** The message at the bottom of the screen; one at a time */
export const currentToast = observable.box<Toast | null>(null, { deep: false });

let lastId = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Shows `text`, with an Undo button (and ⌘Z) when `undo` is given */
export const notify = action((text: string, undo?: () => void) => {
  const id = ++lastId;
  currentToast.set({ id, text, undo });
  clearTimeout(timer);
  timer = setTimeout(
    action(() => {
      if (currentToast.get()?.id === id) currentToast.set(null);
    }),
    undo ? 8000 : 4000
  );
});

export const dismissToast = action(() => currentToast.set(null));

/** Undoes what the current toast offers to undo; false if there is nothing */
export const undoLast = action((): boolean => {
  const toast = currentToast.get();
  if (!toast?.undo) return false;
  currentToast.set(null);
  toast.undo();
  return true;
});
