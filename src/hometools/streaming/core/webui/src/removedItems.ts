/**
 * Deleted / moved / gone files, client side.
 *
 * - `locallyDeletedPaths`: marks that keep a stale server index from bringing
 *   files back (catalogCache.ts, filterApply.ts). One shared object, cleared
 *   in place.
 * - Placeholders: removed tracks stay in the open list as unplayable rows
 *   until it is loaded again. They exist only in the rendered list, never in
 *   `playlistItems` / `filteredItems`, so playback cannot reach them.
 */

import { getState } from "./stateBridge";

export type RemovedReason = "deleted" | "moved" | "gone";
export type RemovedRow = CatalogItem & { _removed?: RemovedReason };

export const REMOVED_LABEL: Record<RemovedReason, string> = {
  deleted: "gel\u00f6scht",
  moved: "verschoben",
  gone: "gel\u00f6scht/verschoben",
};

export const locallyDeletedPaths: Record<string, boolean> = {};

export function clearLocallyDeleted(): void {
  Object.keys(locallyDeletedPaths).forEach((k) => delete locallyDeletedPaths[k]);
}

interface Placeholder {
  view: string;
  item: CatalogItem;
  reason: RemovedReason;
  /** Paths in front of the item, nearest first: anchors for its position. */
  before: string[];
  newPath?: string;
}

let _placeholders: Placeholder[] = [];
let _resumeIndex = -1;

/** Open track list; null for folder grid and search results. */
function viewKey(): string | null {
  const s = getState();
  return s && s.inPlaylist && !s.globalSearchActive ? s.currentPlaylistId + "\x00" + s.currentPath : null;
}

function current(): Placeholder[] {
  if (!_placeholders.length) return [];
  const key = viewKey();
  return _placeholders.filter((p) => p.view === key);
}

export function hasPlaceholders(): boolean {
  return current().length > 0;
}

/** List is loaded again: placeholders go away. */
export function clearPlaceholders(): void {
  _placeholders = [];
  _resumeIndex = -1;
}

/**
 * Remember where `item` sits in the open list. Call before the server request;
 * the returned function adds the placeholder (no-op if the view changed).
 */
export function preparePlaceholder(item: CatalogItem): (reason: RemovedReason, newPath?: string) => void {
  const view = viewKey();
  const path = item.relative_path;
  const paths = withPlaceholders(getState()?.playlistItems ?? []).map((t) => t.relative_path);
  const pos = paths.indexOf(path);
  const before = paths.slice(0, Math.max(pos, 0)).reverse();
  return (reason, newPath) => {
    if (view === null || pos < 0 || view !== viewKey()) return;
    _placeholders = _placeholders.filter((p) => p.item.relative_path !== path);
    _placeholders.push({ view, item, reason, before, newPath });
  };
}

/** `path` holds a file again (moved / renamed there). */
export function forgetRemoved(path: string): void {
  delete locallyDeletedPaths[path];
  _placeholders = _placeholders.filter((p) => p.item.relative_path !== path);
}

/** `items` plus the placeholders of the open list, flagged `_removed`. */
export function withPlaceholders(items: CatalogItem[]): RemovedRow[] {
  const marks = current();
  if (!marks.length) return items;
  // The placeholder stands for the file, also if a stale index or its new location lists it.
  const covered = new Set<string>();
  marks.forEach((p) => {
    covered.add(p.item.relative_path);
    if (p.newPath) covered.add(p.newPath);
  });
  const out: RemovedRow[] = items.filter((t) => !covered.has(t.relative_path));
  marks.forEach((p) => {
    const pos = new Map(out.map((t, i) => [t.relative_path, i]));
    const anchor = p.before.find((rp) => pos.has(rp));
    out.splice(anchor === undefined ? 0 : (pos.get(anchor) as number) + 1, 0, { ...p.item, _removed: p.reason });
  });
  return out;
}

/** Track playing at `playingPath` became a placeholder: "next" continues behind it. */
export function updateResumeIndex(rows: RemovedRow[], playingPath: string): void {
  const pos = playingPath ? rows.findIndex((t) => t._removed && t.relative_path === playingPath) : -1;
  _resumeIndex = pos < 0 ? -1 : rows.slice(0, pos).filter((t) => !t._removed).length;
}

/** Index of the first playable track behind the removed playing one, or -1. */
export function resumeIndex(): number {
  return _resumeIndex;
}
