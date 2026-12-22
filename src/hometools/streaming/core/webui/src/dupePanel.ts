/**
 * playDuplicates' collection step). Dupe state (`_dupeMap` etc.) stays in
 */

import { dupePanelBodyHtml } from "./panelBodies";
import { getState } from "./stateBridge";

type Item = { relative_path?: string; [k: string]: unknown };
type DupeMap = Record<string, number[]>;

/** `currentPlaylistId` of the virtual duplicates list. */
export const DUPLICATES_ID = "__duplicates__";

export function dupeListTitle(groups: number): string {
  return "Duplikate (" + groups + " Gruppen)";
}

export interface DupePanelData {
  allItems: Item[];
  dupeMap: DupeMap;
  dupeSafety: Record<string, boolean> | null;
  dupePaths: Set<string> | null;
}

export interface DupePanelHooks {
  escHtml(s: unknown): string;
  filePlaceholder: string;
  icDuplicate: string;
  icTrash: string;
  /** Trash button: delete allItems[index]. */
  deleteDuplicate(allIndex: number): void;
  /** Row click: panel already closed; navigate + play. */
  playItem(item: Item): void;
}

export function closeDupePanel(): void {
  const backdrop = document.getElementById("dupe-panel-backdrop");
  if (backdrop) backdrop.setAttribute("hidden", "");
}

export function dupeSubtitle(groups: number, files: number): string {
  return groups + " Duplikat-Gruppe" + (groups !== 1 ? "n" : "") + " (" + files + " Dateien)";
}

/** All items of all groups, group by group (natural listening order). */
export function collectDupeItems(dupeMap: DupeMap, allItems: Item[]): Item[] {
  const out: Item[] = [];
  Object.keys(dupeMap).forEach((key) => {
    dupeMap[key].forEach((idx) => {
      const t = allItems[idx];
      if (t) out.push(t);
    });
  });
  return out;
}

export function openDupePanel(d: DupePanelData, h: DupePanelHooks): void {
  const backdrop = document.getElementById("dupe-panel-backdrop");
  const body = document.getElementById("dupe-panel-body");
  if (!backdrop || !body) return;
  const keys = Object.keys(d.dupeMap);
  body.innerHTML = dupePanelBodyHtml(d.allItems as never, d.dupeMap, d.dupeSafety as never, {
    escHtml: h.escHtml,
    filePlaceholder: h.filePlaceholder,
    icDuplicate: h.icDuplicate,
    icTrash: h.icTrash,
  } as never);
  if (keys.length > 0) {
    body.querySelectorAll<HTMLElement>(".dupe-trash-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        h.deleteDuplicate(Number(btn.dataset.allIndex));
      });
    });
    body.querySelectorAll<HTMLElement>(".dupe-group-item").forEach((el) => {
      el.addEventListener("click", () => {
        const t = d.allItems[Number(el.dataset.allIndex)];
        if (!t) return;
        closeDupePanel();
        h.playItem(t);
      });
    });
  }
  const sub = document.getElementById("dupe-panel-subtitle");
  if (sub) sub.textContent = dupeSubtitle(keys.length, d.dupePaths ? d.dupePaths.size : 0);
  backdrop.removeAttribute("hidden");
}

export interface DupeRowPlayHooks {
  itemsUnder(path: string): CatalogItem[];
  showPlaylist(items: CatalogItem[], autoplay: boolean, startIdx: number): void;
  playTrack(idx: number): void;
}
/** Dupe row click: open item's folder (no autoplay), then play its row. */
export function playDupeItem(t: Item, h: DupeRowPlayHooks): void {
  const rp = t.relative_path || "";
  const sl = rp.lastIndexOf("/");
  if (sl <= 0) return;
  const st = getState();
  if (!st) return;
  const folder = rp.substring(0, sl);
  st.currentPath = folder;
  h.showPlaylist(h.itemsUnder(folder), false, 0);
  const idx = getState()!.filteredItems.findIndex((it) => it.relative_path === rp);
  if (idx >= 0) h.playTrack(idx);
}

export interface PlayDuplicatesHooks {
  toast(msg: string): void;
  closePanel(): void;
  destroyPlaylistDragDrop(): void;
  enterTrackListView(opts: { title: string; collapseFilterBar: boolean; resetIndex: boolean }): void;
  rebuildShuffleQueue(startIndex: number): void;
  /** URL restore: open even without groups, a catalog refresh fills the list. */
  allowEmpty?: boolean;
}
/**
 * Show all duplicates as a virtual playlist (`__duplicates__`).
 * State via htState; view entry/side effects via hooks.
 */
export function playDuplicates(dupeMap: DupeMap, h: PlayDuplicatesHooks): void {
  const st = getState();
  if (!st) return;
  const keys = Object.keys(dupeMap);
  if (!keys.length && !h.allowEmpty) {
    h.toast("Keine Duplikate gefunden");
    return;
  }
  const dupeItems = collectDupeItems(dupeMap, st.allItems as Item[]);
  if (!dupeItems.length && !h.allowEmpty) return;
  h.closePanel();
  h.destroyPlaylistDragDrop();
  st.inPlaylist = true;
  st.currentPlaylistId = DUPLICATES_ID;
  st.currentPath = "";
  st.playlistItems = dupeItems as unknown as CatalogItem[];
  h.enterTrackListView({
    title: dupeListTitle(keys.length),
    collapseFilterBar: true,
    resetIndex: true,
  });
  if (st.shuffleMode) h.rebuildShuffleQueue(0);
}
