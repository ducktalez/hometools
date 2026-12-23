/**
 * Track-list detail/table view toggle.
 * (_toggleTrackViewMode/_applyTrackViewMode/_isTrackViewVisible).
 */

import { viewToggleView } from "./chromeHtml";
import { initColumnDrag } from "./columnDrag";

export interface TrackViewModeHooks {
  trackList: HTMLElement;
  trackView: HTMLElement | null;
  viewToggle: HTMLElement | null;
  /** Column widths + header markup of the current layout. */
  template(): string;
  headerHtml(): string;
  onSort(columnId: string): void;
  onMoveColumn(id: string, targetId: string, after: boolean): void;
  icList: string;
  icTable: string;
  getMode(): string;
  setMode(m: string): void;
  rerender(): void;
}

export function isTrackViewVisible(trackView: HTMLElement | null): boolean {
  return !!trackView && !trackView.classList.contains("view-hidden");
}

let _dragCleanup: (() => void) | null = null;

/** Idempotent; called before every list render so header and rows share one layout. */
export function applyTrackViewMode(h: TrackViewModeHooks): void {
  const tableMode = h.getMode() === "table";
  h.trackList.classList.toggle("table-mode", tableMode);
  let hdr = document.getElementById("track-table-header");
  if (tableMode) {
    if (!hdr) {
      hdr = document.createElement("div");
      hdr.id = "track-table-header";
      hdr.className = "track-table-header";
      hdr.addEventListener("click", (e) => {
        const id = (e.target as Element).closest<HTMLElement>("[data-sort]")?.dataset.sort;
        if (id) h.onSort(id);
      });
      _dragCleanup?.();
      _dragCleanup = initColumnDrag({ root: hdr, item: ".th", handle: ".th", axis: "x", onDrop: h.onMoveColumn });
      h.trackList.parentNode?.insertBefore(hdr, h.trackList);
    }
    const html = h.headerHtml();
    if (hdr.innerHTML !== html) hdr.innerHTML = html;
    h.trackView?.style.setProperty("--track-cols", h.template());
  } else if (hdr) {
    _dragCleanup?.();
    _dragCleanup = null;
    hdr.remove();
  }
  if (h.viewToggle && isTrackViewVisible(h.trackView)) {
    const v = viewToggleView(tableMode);
    h.viewToggle.innerHTML = v.useListIcon ? h.icList : h.icTable;
    h.viewToggle.title = v.title;
  }
}

/** rows <-> table; persists, re-applies, forces list rebuild. */
export function toggleTrackViewMode(h: TrackViewModeHooks): void {
  const next = h.getMode() === "table" ? "rows" : "table";
  h.setMode(next);
  try {
    localStorage.setItem("ht-track-view-mode", next);
  } catch {
    /* quota / private mode */
  }
  applyTrackViewMode(h);
  h.rerender();
}

export interface FolderViewModeHooks {
  folderGrid: HTMLElement;
  viewToggle: HTMLElement;
  icList: string;
  icGrid: string;
  viewMode: string;
}

/** Folder-grid list/grid mode + toggle button state. */
export function applyFolderViewMode(h: FolderViewModeHooks): void {
  const g = h.folderGrid.classList;
  const t = h.viewToggle;
  if (h.viewMode === "list") {
    g.add("list-mode");
    t.innerHTML = h.icGrid;
    t.title = "Listenansicht \u2014 Klick f\u00fcr Kachelansicht";
  } else {
    g.remove("list-mode");
    t.innerHTML = h.icList;
    t.title = "Kachelansicht \u2014 Klick f\u00fcr Listenansicht";
  }
}
