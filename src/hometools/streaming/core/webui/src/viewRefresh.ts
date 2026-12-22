/**
 * Recompute the currently open view after a catalog change (delete, move,
 * gone track, background/manual refresh). Virtual lists (duplicates,
 * favorites, playlists, search, ...) stay open; only their items change.
 * Removed tracks stay as placeholders (`removedItems.ts`).
 * Caller updates `allItems` + invalidates caches first.
 */

import { getState, type HtState } from "./stateBridge";
import { indexOfPath } from "./catalogQuery";
import { OFFLINE_PATH } from "./backNav";
import { DUPLICATES_ID, dupeListTitle } from "./dupePanel";
import { hasPlaceholders } from "./removedItems";

export interface ViewRefreshHooks {
  showFolderView(): void;
  /** Folder items (recursive) in the user's folder order. */
  folderItems(path: string): CatalogItem[];
  /** Fresh duplicate groups for `allItems`. */
  duplicates(): { groups: number; items: CatalogItem[] };
  /** Fresh items of favorites / user playlist, or null when unresolvable. */
  resolvePlaylist(id: string): CatalogItem[] | null;
  /** Header title of the open virtual view. */
  setTitle(title: string): void;
  searchTerm(): string;
  globalSearch(needle: string): void;
  /** `playlistItems` after filter + sort, as `applyFilter` will render them. */
  computeFiltered(): CatalogItem[];
  applyFilter(force: boolean): void;
  playingPath(): string;
  /** Lazily rendered row count; restored so the scroll position holds. */
  renderedRows(): number;
  ensureRenderedTo(index: number): void;
  markActive(): void;
}

/** Keep the current order, swap in fresh items, drop missing ones. */
export function remapItems(items: CatalogItem[], allItems: CatalogItem[]): CatalogItem[] {
  const byPath = new Map(allItems.map((it) => [it.relative_path, it]));
  const out: CatalogItem[] = [];
  items.forEach((it) => {
    const fresh = byPath.get(it.relative_path);
    if (fresh) out.push(fresh);
  });
  return out;
}

/** Remapped list; switches to the resolved one if it has additional items. */
function playlistItemsFor(s: HtState, h: ViewRefreshHooks): CatalogItem[] {
  const kept = remapItems(s.playlistItems, s.allItems);
  const resolved = h.resolvePlaylist(s.currentPlaylistId);
  if (!resolved) return kept;
  const have = new Set(kept.map((it) => it.relative_path));
  return resolved.some((it) => !have.has(it.relative_path)) ? resolved : kept;
}

/** Frozen list: survivors of a dissolved group stay until it is loaded again. */
function keepAndAppend(s: HtState, items: CatalogItem[]): CatalogItem[] {
  const kept = remapItems(s.playlistItems, s.allItems);
  const have = new Set(kept.map((it) => it.relative_path));
  return kept.concat(items.filter((it) => !have.has(it.relative_path)));
}

export function refreshCurrentView(h: ViewRefreshHooks): void {
  const s = getState();
  if (!s) return;
  if (!s.inPlaylist) {
    h.showFolderView();
    return;
  }

  const rows = h.renderedRows();
  if (s.globalSearchActive) {
    h.globalSearch(h.searchTerm());
    s.currentIndex = indexOfPath(s.filteredItems, h.playingPath());
    h.markActive();
    return;
  }

  const active = s.filteredItems[s.currentIndex]?.relative_path || h.playingPath();
  const id = s.currentPlaylistId;
  if (id === DUPLICATES_ID) {
    const d = h.duplicates();
    s.playlistItems = hasPlaceholders() ? keepAndAppend(s, d.items) : d.items;
    h.setTitle(dupeListTitle(d.groups));
  } else if (id === "__alltitles__") {
    s.playlistItems = s.allItems.slice();
  } else if (!id || id === "__folder__") {
    const items = h.folderItems(s.currentPath);
    if (!items.length && !hasPlaceholders()) {
      h.showFolderView();
      return;
    }
    s.playlistItems = items;
  } else if (id !== OFFLINE_PATH) {
    s.playlistItems = playlistItemsFor(s, h);
  }

  // Before rendering: rows + shuffle queue read currentIndex.
  s.currentIndex = indexOfPath(h.computeFiltered(), active);
  h.applyFilter(true);
  h.ensureRenderedTo(Math.min(rows, s.filteredItems.length) - 1);
}

/**
 * Index in `after` of the first survivor behind position `pos` of `before`
 * (a removed duplicate can take neighbours with it); last item if none.
 */
export function nextIndexAfterRemoval(before: CatalogItem[], pos: number, after: CatalogItem[]): number {
  for (let i = pos + 1; i < before.length; i++) {
    const idx = indexOfPath(after, before[i].relative_path);
    if (idx >= 0) return idx;
  }
  return after.length - 1;
}
