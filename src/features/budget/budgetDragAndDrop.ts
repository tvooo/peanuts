import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { pointerOutsideOfPreview } from "@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview";
import { setCustomNativeDragPreview } from "@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview";
import { attachClosestEdge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/attach-closest-edge";
import { extractClosestEdge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/extract-closest-edge";
import type { Edge } from "@atlaskit/pragmatic-drag-and-drop-hitbox/types";
import { type RefObject, useEffect, useState } from "react";
import type { Budget, BudgetCategory } from "@/models/Budget";
import type { Ledger } from "@/models/Ledger";

const BUDGET = Symbol("budget");

type DragData = Record<string | symbol, unknown>;

const draggedBudget = (data: DragData) => (data[BUDGET] as Budget | undefined) ?? null;

/** The envelope's name next to the pointer, instead of a picture of the whole row */
function renderPreview(container: HTMLElement, name: string) {
  const preview = document.createElement("div");
  preview.className =
    "rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-sm font-semibold text-ink";
  preview.textContent = name;
  container.append(preview);
}

/**
 * Makes an envelope row draggable, and a place to drop others above or below it.
 * `edge` is where a dragged envelope would go; `dragging` is set while this one is dragged.
 */
export function useBudgetRowDrag(
  ref: RefObject<HTMLElement | null>,
  budget: Budget,
  ledger: Ledger,
  enabled: boolean
) {
  const [edge, setEdge] = useState<Edge | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;
    return combine(
      draggable({
        element,
        getInitialData: () => ({ [BUDGET]: budget }),
        onGenerateDragPreview: ({ nativeSetDragImage }) =>
          setCustomNativeDragPreview({
            nativeSetDragImage,
            getOffset: pointerOutsideOfPreview({ x: "12px", y: "8px" }),
            render: ({ container }) => renderPreview(container, budget.name),
          }),
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => draggedBudget(source.data) !== null,
        getData: ({ input, element }) =>
          attachClosestEdge({}, { input, element, allowedEdges: ["top", "bottom"] }),
        onDrag: ({ self, source }) =>
          setEdge(draggedBudget(source.data) === budget ? null : extractClosestEdge(self.data)),
        onDragLeave: () => setEdge(null),
        onDrop: ({ self, source }) => {
          setEdge(null);
          const moved = draggedBudget(source.data);
          if (!moved) return;
          ledger.moveBudget(
            moved,
            extractClosestEdge(self.data) === "bottom" ? { after: budget } : { before: budget }
          );
        },
      })
    );
  }, [ref, budget, ledger, enabled]);

  return { edge, dragging };
}

/** Makes a group row a place to drop envelopes: they go to the top of the group */
export function useGroupDrop(
  ref: RefObject<HTMLElement | null>,
  category: BudgetCategory | null,
  ledger: Ledger
) {
  const [over, setOver] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => draggedBudget(source.data) !== null,
      onDragEnter: () => setOver(true),
      onDragLeave: () => setOver(false),
      onDrop: ({ source }) => {
        setOver(false);
        const moved = draggedBudget(source.data);
        if (moved) ledger.moveBudget(moved, { firstIn: category });
      },
    });
  }, [ref, category, ledger]);

  return over;
}

/** Whether an envelope is being dragged anywhere */
export function useBudgetDragging() {
  const [dragging, setDragging] = useState(false);
  useEffect(
    () =>
      monitorForElements({
        canMonitor: ({ source }) => draggedBudget(source.data) !== null,
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
    []
  );
  return dragging;
}
