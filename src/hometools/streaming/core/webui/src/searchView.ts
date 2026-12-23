/**
 * Global-search view
 * (globalSearch, searchFolderRows, navigateToSearchFolder, exitGlobalSearch).
 * Data computation lives in `search.ts`, track rows come from the shared list
 * renderer (`trackRender.ts`). State via `htState`, view parts via `SearchViewHooks`.
 */

import { getState } from "./stateBridge";
import { buildFolderMatches, searchItems } from "./search";
import type { FolderMatch } from "./search";
import { searchFolderRowHtml } from "./trackRows";
import { resetRenderGuard } from "./trackRender";

export interface SearchViewHooks {
  /** `_effectiveThreshold` */
  effectiveThreshold(): number;
  /** `showHidden` */
  showHidden(): boolean;
  esc(s: unknown): string;
  filePlaceholder: string;
  icFolderPlay: string;
  /** `_enterTrackListView(opts)` */
  enterTrackListView(opts: Record<string, unknown>): void;
  showFolderView(): void;
}

/** Header title for N search hits ("1 Ergebnis" / "N Ergebnisse"). */
export function searchTitle(total: number): string {
  return total + " Ergebnis" + (total !== 1 ? "se" : "");
}

export function clearSearchInput(): void {
  const inp = document.getElementById("global-search-input") as HTMLInputElement | null;
  if (inp) inp.value = "";
}

export function navigateToSearchFolder(folderPath: string, h: SearchViewHooks): void {
  const st = getState();
  if (st) {
    st.globalSearchActive = false;
    st.currentPath = folderPath || "";
  }
  clearSearchInput();
  h.showFolderView();
}

export function exitGlobalSearch(h: SearchViewHooks): void {
  const st = getState();
  if (st) st.globalSearchActive = false;
  clearSearchInput();
  h.showFolderView();
}

let _folders: FolderMatch[] = [];

/** Folder hits shown above the track rows; the in-list filter box applies to them too. */
export function searchFolderRows(needle: string, h: SearchViewHooks): HTMLElement[] {
  if (!getState()?.globalSearchActive) return [];
  const n = needle.trim().toLowerCase();
  return _folders
    .filter((fm) => !n || fm.path.toLowerCase().includes(n) || fm.displayName.toLowerCase().includes(n))
    .map((fm) => {
      const li = document.createElement("li");
      li.className = "track-item search-folder-item";
      li.innerHTML = searchFolderRowHtml(fm, h.esc, h.filePlaceholder, h.icFolderPlay);
      li.addEventListener("click", () => navigateToSearchFolder(fm.path, h));
      return li;
    });
}

/** Search hits = ordinary track list: same filter, sort and render path as every other view. */
export function globalSearch(needle: string, h: SearchViewHooks): void {
  const st = getState();
  if (!st) return;
  const needleLower = needle.toLowerCase();
  const threshold = h.effectiveThreshold();
  const hiddenActive = threshold > 0 && !h.showHidden();
  _folders = buildFolderMatches(st.allItems, needleLower, hiddenActive, threshold);
  const visible = searchItems(st.allItems, needleLower, hiddenActive, threshold);
  st.globalSearchActive = true;
  // Hidden tracks stay in the list; the filter chain drops or grays them.
  st.playlistItems = hiddenActive ? searchItems(st.allItems, needleLower, false, threshold) : visible;
  st.inPlaylist = true;
  resetRenderGuard(); // other needle, same hit count: rows still differ
  h.enterTrackListView({ title: searchTitle(_folders.length + visible.length), isSearch: true });
}
