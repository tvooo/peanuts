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
const GROUP = Symbol("group");

type DragData = Record<string | symbol, unknown>;

const draggedBudget = (data: DragData) => (data[BUDGET] as Budget | undefined) ?? null;
const draggedGroup = (data: DragData) => (data[GROUP] as BudgetCategory | undefined) ?? null;

/** The name next to the pointer, instead of a picture of the whole row */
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

/**
 * Makes a group row a place to drop envelopes, which go to the top of the group. A group of its
 * own can be dragged, and other groups dropped above or below it: `edge` is where one would go.
 */
export function useGroupRowDrag(
  ref: RefObject<HTMLElement | null>,
  category: BudgetCategory | null,
  ledger: Ledger,
  enabled: boolean
) {
  const [over, setOver] = useState(false);
  const [edge, setEdge] = useState<Edge | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const leave = () => {
      setOver(false);
      setEdge(null);
    };
    return combine(
      ...(category && enabled
        ? [
            draggable({
              element,
              getInitialData: () => ({ [GROUP]: category }),
              onGenerateDragPreview: ({ nativeSetDragImage }) =>
                setCustomNativeDragPreview({
                  nativeSetDragImage,
                  getOffset: pointerOutsideOfPreview({ x: "12px", y: "8px" }),
                  render: ({ container }) => renderPreview(container, category.name),
                }),
              onDragStart: () => setDragging(true),
              onDrop: () => setDragging(false),
            }),
          ]
        : []),
      dropTargetForElements({
        element,
        canDrop: ({ source }) =>
          draggedBudget(source.data) !== null ||
          (category !== null && draggedGroup(source.data) !== null),
        getData: ({ input, element }) =>
          attachClosestEdge({}, { input, element, allowedEdges: ["top", "bottom"] }),
        onDrag: ({ self, source }) => {
          if (draggedBudget(source.data)) setOver(true);
          else
            setEdge(draggedGroup(source.data) === category ? null : extractClosestEdge(self.data));
        },
        onDragLeave: leave,
        onDrop: ({ self, source }) => {
          leave();
          const budget = draggedBudget(source.data);
          const group = draggedGroup(source.data);
          if (budget) ledger.moveBudget(budget, { firstIn: category });
          else if (group && category)
            ledger.moveBudgetCategory(
              group,
              extractClosestEdge(self.data) === "bottom"
                ? { after: category }
                : { before: category }
            );
        },
      })
    );
  }, [ref, category, ledger, enabled]);

  return { over, edge, dragging };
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

/** Whether a group is being dragged anywhere */
export function useGroupDragging() {
  const [dragging, setDragging] = useState(false);
  useEffect(
    () =>
      monitorForElements({
        canMonitor: ({ source }) => draggedGroup(source.data) !== null,
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
    []
  );
  return dragging;
}
