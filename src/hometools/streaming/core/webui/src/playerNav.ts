/**
 * Player-bar navigation helpers
 * (jumpToCurrentTrack, updatePlayerBarActions wiring). Markup/targets live in
 * `playerBarHtml.ts` / `renderWindow.ts`. Shared state (`currentIndex`,
 * `filteredItems`, `playlistItems`, `inPlaylist`, `currentPath`) via
 * `htState`; everything else via hooks.
 *
 * `_deleteItem(...)` (ReferenceError) after its own confirm(). It now calls
 * `deleteTrackFromList`, which asks for confirmation itself.
 */

import { getState } from "./stateBridge";
import { jumpTarget } from "./renderWindow";
import { playerBarActionsHtml } from "./playerBarHtml";

export interface JumpHooks {
  ensureRenderedTo(idx: number): void;
  markActive(): void;
  itemsUnder(path: string): CatalogItem[];
  showPlaylist(items: CatalogItem[], autoplay: boolean): void;
}

/** Current track from filtered list, falling back to the playlist list. */
function currentTrack(): CatalogItem | null {
  const st = getState();
  if (!st || st.currentIndex < 0) return null;
  return st.filteredItems[st.currentIndex] || st.playlistItems[st.currentIndex] || null;
}

/** Scroll to (navigating to its folder first if needed) the playing track. */
export function jumpToCurrentTrack(h: JumpHooks): void {
  const st = getState();
  const t = currentTrack();
  if (!st || !t) return;
  const savedRp = t.relative_path || "";
  const jt = jumpTarget(t, st.inPlaylist, st.currentPath);
  if (jt.sameView) {
    h.ensureRenderedTo(st.currentIndex);
    h.markActive();
    return;
  }
  st.currentPath = jt.folder;
  const items = h.itemsUnder(st.currentPath);
  if (!items.length) return;
  h.showPlaylist(items, false);
  // filteredItems was replaced by showPlaylist -> re-find the playing track.
  const newIdx = st.filteredItems.findIndex((fi) => fi.relative_path === savedRp);
  if (newIdx >= 0) {
    st.currentIndex = newIdx;
    h.ensureRenderedTo(newIdx);
    h.markActive();
  }
}

export interface PlayerBarActionsHooks {
  container(): HTMLElement | null;
  esc(s: unknown): string;
  icDots: string;
  openTrackCtxMenu(btn: HTMLElement, relativePath: string | undefined, title: string | undefined): void;
}

/** Re-render + wire the right-hand player-bar actions for the current track. */
export function updatePlayerBarActions(h: PlayerBarActionsHooks): void {
  const box = h.container();
  if (!box) return;
  const t = currentTrack();
  if (!t) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = playerBarActionsHtml(t, h.esc, h.icDots);
  const kbBtn = box.querySelector<HTMLElement>("#player-bar-kebab");
  if (kbBtn) {
    kbBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      h.openTrackCtxMenu(kbBtn, kbBtn.dataset.relativePath, kbBtn.dataset.title);
    });
  }
}

