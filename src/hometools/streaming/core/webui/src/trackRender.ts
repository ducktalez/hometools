/**
 * renderTracks Sets
 * `htState.filteredItems`, updates the count label, applies the render guard
 * (skips the DOM rebuild when nothing visible changed) and hands over to the
 * windowed renderer. Render-guard key private here; reset via
 * `resetRenderGuard()` whenever `allItems` changes.
 */

import { getState } from "./stateBridge";
import { ensureDupeIndex } from "./dupeState";
import { layoutKey, trackLayout } from "./trackLayout";
import { getProgressPath } from "./progress";
import { updateResumeIndex, type RemovedRow } from "./removedItems";
import { rebuildShuffleQueue } from "./shuffle";
import { emptyManualPlaylistId, emptyPlaylistHtml, ADD_BTN_ID } from "./trackPicker";

export interface FilterSnapshot {
  rating: number;
  fav: boolean;
  genre: string;
}

export interface RenderTracksHooks {
  itemNoun: string;
  debugFilter: boolean;
  trackList: HTMLElement;
  trackCount: HTMLElement | null;
  searchInput: HTMLInputElement | null;
  sortField: HTMLSelectElement | null;
  getFilter(): FilterSnapshot;
  effectiveThreshold(): number;
  showHidden(): boolean;
  stopRenderObserver(): void;
  startWindowedRender(rows: CatalogItem[]): void;
  /** Extra rows above the tracks (folder hits of the global search). */
  leadingRows(): HTMLElement[];
  markActive(): void;
  openTrackPicker(playlistId: string): void;
  /** Sync table header/column widths with the current layout. */
  syncHeader(): void;
}

type Track = RemovedRow & { _debugReason?: string; _hiddenShown?: boolean };

let _rgKey = "";

/** Force the next renderTracks() to rebuild the DOM. */
export function resetRenderGuard(): void {
  _rgKey = "";
}

/** Fingerprint of every input that can change the rendered list. */
export function renderGuardKey(
  playlistId: string,
  currentPath: string,
  search: string,
  sort: string,
  trackCount: number,
  f: FilterSnapshot,
  threshold: number,
  showHidden: boolean,
  justRated: string | null,
  tools = ""
): string {
  return [
    playlistId || "",
    currentPath,
    search,
    sort,
    String(trackCount),
    String(f.rating),
    f.fav ? "1" : "0",
    f.genre || "",
    String(threshold),
    showHidden ? "1" : "0",
    justRated || "",
    tools,
  ].join("\x00");
}

export function renderTracks(tracks: Track[], force: boolean | undefined, h: RenderTracksHooks): void {
  const st = getState();
  if (!st) return;
  const layout = trackLayout();
  if (layout.dupes) ensureDupeIndex(st.allItems);
  /* Debug-dimmed items stay out of filteredItems / shuffle */
  const rows = h.debugFilter ? tracks.filter((t) => !t._debugReason) : tracks;
  /* Placeholders are rendered only, never playable */
  const realTracks = rows.some((t) => t._removed) ? rows.filter((t) => !t._removed) : rows;
  st.filteredItems = realTracks;
  updateResumeIndex(rows, st.currentIndex < 0 ? getProgressPath() : "");
  if (st.shuffleMode) rebuildShuffleQueue(st.currentIndex >= 0 ? st.currentIndex : 0);

  const hiddenShown = realTracks.filter((t) => !!t._hiddenShown).length;
  const visible = realTracks.length - hiddenShown;
  const lead = h.leadingRows();
  if (h.trackCount) {
    h.trackCount.textContent =
      (lead.length ? lead.length + " Ordner \u00b7 " : "") + visible + " " + (visible !== 1 ? h.itemNoun + "s" : h.itemNoun);
  }

  h.syncHeader(); // before guard: sort marker can change alone
  const key = renderGuardKey(
    st.currentPlaylistId,
    st.currentPath,
    h.searchInput ? h.searchInput.value.trim() : "",
    h.sortField ? h.sortField.value : "",
    tracks.length,
    h.getFilter(),
    h.effectiveThreshold(),
    h.showHidden(),
    st.justRatedPath,
    layoutKey(layout) + (st.globalSearchActive ? "\x00search" : "")
  );
  if (!force && key === _rgKey && h.trackList.children.length > 0) {
    h.markActive(); /* nothing visually changed — refresh highlight only */
    return;
  }
  _rgKey = key;

  h.stopRenderObserver();
  h.trackList.innerHTML = "";
  lead.forEach((li) => h.trackList.appendChild(li));

  if (!tracks.length) {
    if (lead.length) return;
    const emptyPlId = st.globalSearchActive ? "" : emptyManualPlaylistId();
    if (emptyPlId) {
      h.trackList.innerHTML = emptyPlaylistHtml();
      const addBtn = document.getElementById(ADD_BTN_ID);
      if (addBtn) addBtn.addEventListener("click", () => h.openTrackPicker(emptyPlId));
      return;
    }
    h.trackList.innerHTML = '<li class="empty-hint">No matching items.</li>';
    return;
  }
  /* Episode-gap placeholders, sentinel, first batch, lazy observer: trackRenderWindow.ts */
  h.startWindowedRender(rows);
}

