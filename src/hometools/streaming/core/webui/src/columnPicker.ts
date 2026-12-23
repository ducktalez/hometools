/** Column picker popover ("Spalten" in the filter bar): choice + order. */

import { initColumnDrag } from "./columnDrag";
import {
  availableColumns, columnById, columnLabel, moveColumn, resetColumns, selectedColumnIds, setColumnSelected, type TrackColumn,
} from "./trackColumns";

const POPOVER_ID = "ht-column-picker";

export interface ColumnPickerOptions {
  isVideo: boolean;
  /** Table view active? Detail view supports only some columns yet. */
  table: boolean;
  icGrip: string;
  onChange(): void;
}

let _cleanup: (() => void) | null = null;

/** Chosen columns first, in their order; the rest below. */
export function columnPickerHtml(o: Pick<ColumnPickerOptions, "isVideo" | "table" | "icGrip">): string {
  const on = selectedColumnIds(o.isVideo);
  const row = (c: TrackColumn, chosen: boolean): string =>
    '<div class="column-picker-row' + (chosen ? " is-on" : "") + '" data-col-id="' + c.id + '">' +
    '<label class="filter-popover-toggle"><input type="checkbox" data-col="' + c.id + '"' +
    (chosen ? " checked" : "") + (c.prio === 0 ? " disabled" : "") + "> " + columnLabel(c, o.isVideo) + "</label>" +
    (chosen ? '<span class="column-grip" title="Ziehen zum Verschieben">' + o.icGrip + "</span>" : "") + "</div>";
  return (
    '<div class="filter-popover-label">Spalten</div>' +
    (o.table ? "" : '<div class="column-picker-hint">Detailansicht: bisher nur \u201eOrdner\u201c</div>') +
    '<div class="column-picker-list">' +
    on.map((id) => row(columnById(id)!, true)).join("") +
    availableColumns(o.isVideo).filter((c) => !on.includes(c.id)).map((c) => row(c, false)).join("") +
    '</div><button type="button" class="filter-popover-reset">Standard</button>'
  );
}

export function closeColumnPicker(): void {
  if (_cleanup) _cleanup();
  _cleanup = null;
  document.getElementById(POPOVER_ID)?.remove();
}

/** Open anchored to `btn`, or close if already open. */
export function toggleColumnPicker(btn: HTMLElement, o: ColumnPickerOptions): void {
  if (document.getElementById(POPOVER_ID)) {
    closeColumnPicker();
    return;
  }
  const rect = btn.getBoundingClientRect();
  const pop = document.createElement("div");
  pop.id = POPOVER_ID;
  pop.className = "filter-popover column-picker";
  pop.innerHTML = columnPickerHtml(o);
  document.body.appendChild(pop);
  pop.style.left = Math.max(4, Math.min(rect.left, window.innerWidth - pop.offsetWidth - 4)) + "px";
  const maxTop = window.innerHeight - pop.offsetHeight - 6;
  pop.style.top = Math.max(4, Math.min(rect.bottom + 6, maxTop)) + "px";

  const refresh = (focusId = ""): void => {
    const top = pop.querySelector(".column-picker-list")?.scrollTop ?? 0;
    pop.innerHTML = columnPickerHtml(o);
    const list = pop.querySelector(".column-picker-list");
    if (list) list.scrollTop = top;
    if (focusId) pop.querySelector<HTMLElement>('[data-col="' + focusId + '"]')?.focus({ preventScroll: true });
    o.onChange();
  };
  pop.addEventListener("change", (e) => {
    const cb = e.target as HTMLInputElement;
    if (!cb.dataset.col) return;
    setColumnSelected(cb.dataset.col, cb.checked, o.isVideo);
    refresh(cb.dataset.col);
  });
  pop.addEventListener("click", (e) => {
    e.stopPropagation(); // innerHTML swap detaches target -> would count as outside click
    if (!(e.target as Element).closest(".filter-popover-reset")) return;
    resetColumns();
    refresh();
  });
  const stopDrag = initColumnDrag({
    root: pop,
    item: ".column-picker-row.is-on",
    handle: ".column-grip",
    axis: "y",
    onDrop: (id, targetId, after) => {
      moveColumn(id, targetId, after, o.isVideo);
      refresh();
    },
  });

  const onOutside = (e: Event): void => {
    const t = e.target as Node;
    if (!pop.contains(t) && !btn.contains(t)) closeColumnPicker();
  };
  const onEsc = (e: KeyboardEvent): void => {
    if (e.key === "Escape") closeColumnPicker();
  };
  const timer = setTimeout(() => {
    document.addEventListener("click", onOutside);
    document.addEventListener("keydown", onEsc);
  }, 0);
  _cleanup = () => {
    clearTimeout(timer);
    stopDrag();
    document.removeEventListener("click", onOutside);
    document.removeEventListener("keydown", onEsc);
  };
}
