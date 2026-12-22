/**
 * Library mutations in the UI: delete (list / duplicate panel), gone-track
 * removal, move-to-folder.
 * (_deleteTrackFromList, _deleteDuplicateFile, _removeGoneTrack,
 * moveFileToFolder). Player state via htState; `_deletePending` is private
 * here (only these functions read it); DOM/render side via hooks.
 * Removed files are marked + kept as placeholders via `removedItems.ts`.
 */

import { getState } from "./stateBridge";
import { apiUrl } from "./apiPaths";
import { indexOfPath, withoutPath } from "./catalogQuery";
import { currentFolderOf } from "./pathUtils";
import { saveRecentMoveTarget } from "./recentMoveTargets";
import { nextIndexAfterRemoval } from "./viewRefresh";
import { forgetRemoved, locallyDeletedPaths, preparePlaceholder } from "./removedItems";

export interface LibraryOpsHooks {
  toast(msg: string): void;
  /** Dupe map + folder cache invalidation (app). */
  invalidateCaches(): void;
  saveCatalogCache(items: unknown[]): void;
  /** Recompute the open view in place (`viewRefresh.ts`). */
  refreshView(): void;
  playTrack(index: number): void;
  progressRelPath(): string;
  /** Play button -> paused icon. */
  showPausedIcon(): void;
  /** Re-render open dupe panel. */
  reopenDupePanel(): void;
}

let deletePending: string | null = null;

function isCurrent(path: string): boolean {
  const s = getState();
  return !!s && s.filteredItems[s.currentIndex]?.relative_path === path;
}

/** Re-render with `path` out of the playable items; `advance` = it was playing, go on with its successor. */
function refreshAfterRemoval(path: string, advance: boolean, h: LibraryOpsHooks): void {
  const s = getState();
  if (!s) return;
  const before = s.filteredItems;
  const pos = indexOfPath(before, path);
  s.playlistItems = withoutPath(s.playlistItems, path);
  if (!s.inPlaylist) {
    // Folder grid: filteredItems is the still-playing list, not re-rendered.
    const active = before[s.currentIndex]?.relative_path;
    s.filteredItems = withoutPath(before, path);
    s.currentIndex = indexOfPath(s.filteredItems, active);
  }
  h.refreshView();
  if (advance && s.filteredItems.length > 0) {
    h.playTrack(nextIndexAfterRemoval(before, pos, s.filteredItems));
  }
}

function postJson(url: string, body: unknown, failMsg: string): Promise<Record<string, unknown>> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then((r) => {
    if (!r.ok) {
      return r.json().then((d: { detail?: string }) => {
        throw new Error(d.detail || failMsg);
      });
    }
    return r.json();
  });
}

function errMsg(err: unknown): string {
  return String((err as Error)?.message || err);
}

export function deleteTrackFromList(filteredIdx: number, h: LibraryOpsHooks): void {
  const s = getState();
  if (!s) return;
  const t = s.filteredItems[filteredIdx];
  if (!t) return;
  const name = t.title || t.relative_path;
  if (!confirm('Datei "' + name + '" in den Papierkorb verschieben?')) return;
  const addPlaceholder = preparePlaceholder(t);
  deletePending = t.relative_path;
  postJson(apiUrl("delete"), { path: t.relative_path }, "Fehler")
    .then(() => {
      locallyDeletedPaths[t.relative_path] = true;
      addPlaceholder("deleted");
      s.allItems = withoutPath(s.allItems, t.relative_path);
      h.invalidateCaches();
      h.saveCatalogCache(s.allItems);
      h.toast("Datei gel\u00f6scht: " + name);
      deletePending = null;
      refreshAfterRemoval(t.relative_path, isCurrent(t.relative_path), h);
    })
    .catch((err) => {
      deletePending = null;
      h.toast("L\u00f6schen fehlgeschlagen: " + errMsg(err));
    });
}

export function deleteDuplicateFile(allIndex: number, h: LibraryOpsHooks): void {
  const s = getState();
  if (!s) return;
  const t = s.allItems[allIndex];
  if (!t) return;
  const name = t.title || t.relative_path;
  if (!confirm('Datei "' + name + '" in den Papierkorb verschieben?')) return;
  const addPlaceholder = preparePlaceholder(t);
  postJson(apiUrl("delete"), { path: t.relative_path }, "Fehler")
    .then(() => {
      locallyDeletedPaths[t.relative_path] = true;
      addPlaceholder("deleted");
      s.allItems = withoutPath(s.allItems, t.relative_path);
      h.invalidateCaches();
      h.saveCatalogCache(s.allItems);
      h.toast("Datei gel\u00f6scht: " + name);
      refreshAfterRemoval(t.relative_path, isCurrent(t.relative_path), h);
      h.reopenDupePanel();
    })
    .catch((err) => {
      h.toast("L\u00f6schen fehlgeschlagen: " + errMsg(err));
    });
}

/** Track 404'd in the player: drop from lists, no server call. */
export function removeGoneTrack(relativePath: string, h: LibraryOpsHooks): void {
  const s = getState();
  if (!s) return;
  if (deletePending === relativePath) return;
  h.toast("Datei nicht gefunden");
  const wasPlaying = relativePath === h.progressRelPath();
  const gone = s.playlistItems.find((t) => t.relative_path === relativePath);
  if (gone) preparePlaceholder(gone)("gone");
  s.allItems = withoutPath(s.allItems, relativePath);
  h.invalidateCaches();
  h.saveCatalogCache(s.allItems);
  h.showPausedIcon();
  refreshAfterRemoval(relativePath, wasPlaying && s.inPlaylist, h);
}

export function moveFileToFolder(idx: number, targetFolder: string, h: LibraryOpsHooks): void {
  const s = getState();
  if (!s) return;
  const t = s.filteredItems[idx];
  if (!t) return;
  if (targetFolder === currentFolderOf(t)) {
    h.toast("Datei ist bereits in diesem Ordner");
    return;
  }
  const addPlaceholder = preparePlaceholder(t);
  postJson(apiUrl("move"), { path: t.relative_path, target_folder: targetFolder }, "Move failed")
    .then((d) => {
      if (!d || !d.ok) return;
      saveRecentMoveTarget(targetFolder);
      const newPath = String(d.new_path);
      forgetRemoved(newPath);
      locallyDeletedPaths[t.relative_path] = true;
      addPlaceholder("moved", newPath);
      for (let i = 0; i < s.allItems.length; i++) {
        if (s.allItems[i].relative_path === t.relative_path) {
          s.allItems[i] = Object.assign({}, s.allItems[i], {
            relative_path: newPath,
            stream_url: String(s.allItems[i].stream_url).replace(
              encodeURIComponent(t.relative_path),
              encodeURIComponent(newPath)
            ),
            artist: targetFolder,
          });
          break;
        }
      }
      // Stale old-path entry would reappear once the locallyDeleted mark is pruned.
      s.playlistItems = withoutPath(s.playlistItems, t.relative_path);
      h.invalidateCaches();
      h.saveCatalogCache(s.allItems);
      h.toast("Verschoben nach " + targetFolder);
      h.refreshView();
    })
    .catch((err) => {
      h.toast("Fehler: " + ((err as Error)?.message || "Verschieben fehlgeschlagen"));
    });
}

/** Rewrite path-bearing fields of `t` after rename/move to `newPath`. */
export function withNewPath<T extends CatalogItem>(t: T, newPath: string): T {
  return Object.assign({}, t, {
    relative_path: newPath,
    stream_url: String(t.stream_url).replace(encodeURIComponent(t.relative_path), encodeURIComponent(newPath)),
  });
}

/** Rename file in place (`newName` = full filename incl. extension). Resolves new path or null. */
export function renameFile(relativePath: string, newName: string, h: LibraryOpsHooks): Promise<string | null> {
  const s = getState();
  if (!s) return Promise.resolve(null);
  return postJson(apiUrl("rename"), { path: relativePath, new_name: newName }, "Umbenennen fehlgeschlagen")
    .then((d) => {
      if (!d || !d.ok) throw new Error("Umbenennen fehlgeschlagen");
      const newPath = String(d.new_path);
      forgetRemoved(newPath);
      if (newPath !== relativePath) locallyDeletedPaths[relativePath] = true;
      const patch = (arr: CatalogItem[]) => {
        for (let i = 0; i < arr.length; i++) {
          if (arr[i].relative_path === relativePath) arr[i] = withNewPath(arr[i], newPath);
        }
      };
      patch(s.allItems);
      patch(s.playlistItems);
      patch(s.filteredItems);
      h.invalidateCaches();
      h.saveCatalogCache(s.allItems);
      h.toast("Umbenannt: " + newName);
      return newPath;
    })
    .catch((err) => {
      h.toast("Fehler: " + errMsg(err));
      return null;
    });
}




