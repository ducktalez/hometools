/**
 * Pointer drag to reorder columns: table header (x) and picker list (y).
 * Works by ids, so a re-render during the drag is harmless. Items carry
 * `data-col-id`. Rows of a playlist: `playlistDragDrop.ts`.
 */

export interface ColumnDragOptions {
  root: HTMLElement;
  /** Draggable items. */
  item: string;
  /** Part of the item that starts the drag. */
  handle: string;
  axis: "x" | "y";
  onDrop(id: string, targetId: string, after: boolean): void;
}

const MOVE_THRESHOLD = 6;

/** Item under/next to `pos` and side of it; `spans` = [start, end] in order. */
export function dropTarget(spans: [number, number][], pos: number): { index: number; after: boolean } | null {
  if (!spans.length) return null;
  let index = spans.findIndex(([, end]) => pos <= end);
  if (index < 0) index = spans.length - 1;
  const [start, end] = spans[index];
  return { index, after: pos > (start + end) / 2 };
}

/** The click that follows a drag must not sort or close the picker. */
function suppressNextClick(): void {
  const swallow = (e: Event): void => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, true), 0);
}

/** Attach; returns the cleanup function. */
export function initColumnDrag(o: ColumnDragOptions): () => void {
  let dragId = "";
  let start = 0;
  let dragging = false;
  let target: { id: string; after: boolean } | null = null;

  const items = (): HTMLElement[] => Array.from(o.root.querySelectorAll<HTMLElement>(o.item));
  const posOf = (e: PointerEvent): number => (o.axis === "x" ? e.clientX : e.clientY);

  function mark(): void {
    items().forEach((it) => {
      const id = it.dataset.colId;
      const t = target && target.id === id && id !== dragId ? target : null;
      it.classList.toggle("is-dragging", dragging && id === dragId);
      it.classList.toggle("drop-before", !!t && !t.after);
      it.classList.toggle("drop-after", !!t && t.after);
    });
  }

  function stop(): void {
    if (!dragId) return;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", stop);
    window.removeEventListener("keydown", onKey, true);
    dragging = false;
    target = null;
    mark();
    dragId = "";
  }

  function onMove(e: PointerEvent): void {
    const pos = posOf(e);
    if (!dragging && Math.abs(pos - start) < MOVE_THRESHOLD) return;
    dragging = true;
    const list = items();
    const spans = list.map((it): [number, number] => {
      const r = it.getBoundingClientRect();
      return o.axis === "x" ? [r.left, r.right] : [r.top, r.bottom];
    });
    const hit = dropTarget(spans, pos);
    target = hit ? { id: list[hit.index].dataset.colId || "", after: hit.after } : null;
    mark();
  }

  function onUp(): void {
    const id = dragId;
    const t = target;
    if (dragging) suppressNextClick();
    stop();
    if (t && t.id && t.id !== id) o.onDrop(id, t.id, t.after);
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key !== "Escape" || !dragging) return;
    e.stopPropagation();
    stop();
  }

  function onDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const item = (e.target as Element).closest(o.handle)?.closest<HTMLElement>(o.item);
    if (!item?.dataset.colId) return;
    stop();
    dragId = item.dataset.colId;
    start = posOf(e);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", onKey, true);
  }

  o.root.addEventListener("pointerdown", onDown);
  return () => {
    stop();
    o.root.removeEventListener("pointerdown", onDown);
  };
}
