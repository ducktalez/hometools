/**
 * Library hook wiring. Replaces the hook-builder glue formerly in
 * folder list, move widget, context menus, rating, favorites, edit modal and
 * resolved per call, so declaration order in the closure script does not matter).
 */

import { getState } from "./stateBridge";
import { apiBase, apiUrl } from "./apiPaths";
import { getDom } from "./dom";
import { invalidateDupeIndex, ensureDupeIndex } from "./dupeState";
import { collectDupeItems, openDupePanel, closeDupePanel, playDupeItem, playDuplicates } from "./dupePanel";
import {
  deleteTrackFromList,
  deleteDuplicateFile,
  removeGoneTrack,
  moveFileToFolder,
  renameFile,
  type LibraryOpsHooks,
} from "./libraryOps";
import { getAllFolders, invalidateFolderCache } from "./folderCache";
import { getRecentMoveTargets } from "./recentMoveTargets";
import { currentFolderOf } from "./pathUtils";
import { openCtxMenu, revealInExplorer, type CtxItem } from "./ctxMenu";
import { actionById, trackMenuItems, type ActionHooks, type ActionIcons } from "./trackActions";
import { actionEnv } from "./trackLayout";
import { indexOfPath } from "./catalogQuery";
import { queueIndexOf } from "./queue";
import { isCurrentTrack } from "./metadataSave";
import {
  renderPlayerRating,
  patchAllItemsRating,
  updateTrackRatingBar,
  setRating,
  setInlineRating,
  type RatingHooks,
} from "./rating";
import { loadFavorites, updateFavoriteButtons, toggleFavorite, type FavoritesHooks } from "./favorites";
import {
  initEditModalRatingEvents,
  openEditModal,
  closeEditModal,
  submitEditModal,
  type EditModalHooks,
} from "./editModal";
import { FAVORITES_ORDER_KEY, folderOrderKey, loadOrder, saveOrder, loadOrderAsync, sortByOrder } from "./customOrder";
import { resetRenderGuard } from "./trackRender";
import { getProgressPath } from "./progress";
import { rebuildShuffleQueue } from "./shuffle";

export interface LibraryCfg {
  itemNoun: string;
  /** Icons of the track action registry. */
  icActions: ActionIcons;
  filePlaceholder: string;
  ratingWriteEnabled: boolean;
  metadataEditEnabled: boolean;
  icPlay: string;
  icDuplicate: string;
  icTrash: string;
  icStarFilled: string;
  icStarEmpty: string;
}

export interface LibraryDeps {
  esc(s: unknown): string;
  toast(msg: string): void;
  applyFilter(): void;
  markActive(): void;
  refreshView(): void;
  showPlaylist(items: CatalogItem[], autoplay: boolean, startIdx: number): void;
  playTrack(idx: number): void;
  itemsUnder(path: string): CatalogItem[];
  destroyPlaylistDragDrop(): void;
  enterTrackListView(opts: { title: string; resetIndex: boolean }): void;
  saveCatalogCache(items: unknown[]): void;
  downloadState: ActionHooks["downloadState"];
  downloadTrack: ActionHooks["downloadTrack"];
  cancelDownload: ActionHooks["cancelDownload"];
  deleteTrackDownload: ActionHooks["deleteTrackDownload"];
  addToQueue: ActionHooks["addToQueue"];
  removeFromQueue: ActionHooks["removeFromQueue"];
  openBpmMenu(item: CatalogItem, btn: HTMLElement): void;
  loadUserPlaylists(): Promise<unknown>;
  openPlaylistModal(relativePath: string): void;
  /** After favorites changed (nav sidebar). */
  onFavoritesChanged(): void;
  removeFromUserPlaylist(relativePath: string): void;
  filterFavActive(): boolean;
}

export function createLibraryWiring(cfg: LibraryCfg, deps: () => LibraryDeps) {
  const text = (k: "playerTitle" | "playerArtist", v: string): void => {
    const e = getDom()[k];
    if (e) e.textContent = v;
  };

  const setPlayerText = (title: string, artist: string): void => {
    text("playerTitle", title);
    text("playerArtist", artist);
  };

  const invalidateDupeMap = (): void => {
    invalidateDupeIndex();
    resetRenderGuard();
  };

  const opsHooks = (): LibraryOpsHooks => {
    const d = deps();
    return {
      toast: d.toast,
      invalidateCaches: () => {
        invalidateDupeMap();
        invalidateFolderCache();
      },
      saveCatalogCache: d.saveCatalogCache,
      refreshView: d.refreshView,
      playTrack: d.playTrack,
      progressRelPath: getProgressPath,
      showPausedIcon: () => {
        const b = getDom().btnPlay;
        if (b) b.innerHTML = cfg.icPlay;
      },
      reopenDupePanel: openDupe,
    };
  };

  const ratingHooks = (): RatingHooks => {
    const d = deps();
    return {
      writeEnabled: cfg.ratingWriteEnabled,
      icStarFilled: cfg.icStarFilled,
      icStarEmpty: cfg.icStarEmpty,
      toast: d.toast,
      applyFilter: d.applyFilter,
      markActive: d.markActive,
      rebuildShuffleQueue,
    };
  };

  const favHooks = (): FavoritesHooks => {
    const d = deps();
    return { apiBase: apiBase(), toast: d.toast, applyFilter: d.applyFilter, filterFavActive: d.filterFavActive, onChanged: d.onFavoritesChanged };
  };

  const editHooks = (): EditModalHooks => {
    const d = deps();
    return {
      metadataEditEnabled: cfg.metadataEditEnabled,
      ratingWriteEnabled: cfg.ratingWriteEnabled,
      icStarFilled: cfg.icStarFilled,
      icStarEmpty: cfg.icStarEmpty,
      toast: d.toast,
      applyFilter: d.applyFilter,
      renderPlayerRating: (s) => renderPlayerRating(s, ratingHooks()),
      rebuildShuffleQueue,
      setPlayerText,
      saveCatalogCache: () => d.saveCatalogCache(getState()?.allItems ?? []),
      renameFile: (rp, newName) => renameFile(rp, newName, opsHooks()),
    };
  };

  const allFolders = (): string[] => getAllFolders(getState()?.allItems ?? []);

  function openDupe(): void {
    const d = deps();
    const items = getState()?.allItems ?? [];
    const di = ensureDupeIndex(items);
    openDupePanel(
      { allItems: items, dupeMap: di.map, dupeSafety: di.safety, dupePaths: di.paths } as never,
      {
        escHtml: d.esc,
        filePlaceholder: cfg.filePlaceholder,
        icDuplicate: cfg.icDuplicate,
        icTrash: cfg.icTrash,
        deleteDuplicate: (i) => deleteDuplicateFile(i, opsHooks()),
        playItem: (t) => playDupeItem(t, { itemsUnder: d.itemsUnder, showPlaylist: d.showPlaylist, playTrack: d.playTrack }),
      },
    );
  }

  const openCtx = (btn: HTMLElement, items: CtxItem[]): void => openCtxMenu(btn, items, deps().esc);
  const reveal = (relativePath: string | undefined): void => {
    void revealInExplorer(relativePath ?? "", { apiPath: apiUrl("reveal"), toast: deps().toast });
  };

  /** Second menu level: recent targets first, then every folder. */
  const openMoveMenu = (item: CatalogItem, index: number, btn: HTMLElement): void => {
    const current = currentFolderOf(item);
    const all = allFolders().filter((f) => f !== current);
    const recent = getRecentMoveTargets().filter((f) => all.includes(f));
    if (!all.length) {
      deps().toast("Keine anderen Ordner vorhanden");
      return;
    }
    const entry = (f: string, heading?: string): CtxItem => ({
      icon: cfg.icActions.folder,
      label: f,
      heading,
      onClick: () => moveFileToFolder(index, f, opsHooks()),
    });
    const rest = all.filter((f) => !recent.includes(f));
    openCtx(
      btn,
      recent
        .map((f, i) => entry(f, i === 0 ? "Zuletzt verwendet" : undefined))
        .concat(rest.map((f, i) => entry(f, i === 0 ? "Verschieben nach" : undefined))),
    );
  };

  /** Everything registry actions need; same set for row button, kebab and player bar. */
  const actionHooks = (): ActionHooks => {
    const d = deps();
    return {
      itemNoun: cfg.itemNoun,
      downloadState: d.downloadState,
      downloadTrack: d.downloadTrack,
      cancelDownload: d.cancelDownload,
      deleteTrackDownload: d.deleteTrackDownload,
      isFavorite: (rp) => !!getState()?.savedFavorites[rp],
      toggleFavorite: (item) => toggleFavorite(item, favHooks()),
      queueIndexOf: (rp) => queueIndexOf(getState()?.userQueue, rp),
      addToQueue: d.addToQueue,
      removeFromQueue: d.removeFromQueue,
      openPlaylistModalFor: (rp) => {
        void d.loadUserPlaylists().then(() => d.openPlaylistModal(rp));
      },
      removeFromPlaylist: d.removeFromUserPlaylist,
      revealInExplorer: reveal,
      openEditModal: (item) => openEditModal(item, editHooks()),
      openMoveMenu,
      openBpmMenu: (item, _index, btn) => d.openBpmMenu(item, btn),
      deleteTrackFromList: (i) => deleteTrackFromList(i, opsHooks()),
      showToast: d.toast,
    };
  };

  const openMenuFor = (item: CatalogItem | undefined, index: number, btn: HTMLElement): void => {
    if (item) openCtx(btn, trackMenuItems(item, index, btn, actionEnv(), cfg.icActions, actionHooks()));
  };

  const orderKey = (p: string): string => folderOrderKey(p);

  return {
    invalidateDupeMap,
    openDupePanel: openDupe,
    closeDupePanel,
    playDuplicates(allowEmpty?: boolean): void {
      const d = deps();
      playDuplicates(ensureDupeIndex(getState()?.allItems ?? []).map, {
        toast: d.toast,
        closePanel: closeDupePanel,
        destroyPlaylistDragDrop: d.destroyPlaylistDragDrop,
        enterTrackListView: d.enterTrackListView,
        rebuildShuffleQueue,
        allowEmpty,
      });
    },
    duplicateItems(): { groups: number; items: CatalogItem[] } {
      const all = getState()?.allItems ?? [];
      const map = ensureDupeIndex(all).map;
      return { groups: Object.keys(map).length, items: collectDupeItems(map, all) as unknown as CatalogItem[] };
    },
    deleteDuplicateFile: (i: number) => deleteDuplicateFile(i, opsHooks()),
    removeGoneTrack: (rp: string) => removeGoneTrack(rp, opsHooks()),
    deleteTrackFromList: (i: number) => deleteTrackFromList(i, opsHooks()),
    moveFileToFolder: (i: number, target: string) => moveFileToFolder(i, target, opsHooks()),
    renameFile: (rp: string, newName: string) => renameFile(rp, newName, opsHooks()),
    getAllFolders: allFolders,
    runAction(id: string, index: number, btn: HTMLElement): void {
      const item = getState()?.filteredItems[index];
      if (item) actionById(id)?.run({ item, index, btn, h: actionHooks() });
    },
    openTrackMenu: (index: number, btn: HTMLElement): void =>
      openMenuFor(getState()?.filteredItems[index], index, btn),
    openCtxMenu: openCtx,
    /** Player bar: track may be outside the current list (index -1). */
    openTrackCtxMenu(btn: HTMLElement, relativePath: string | undefined): void {
      const s = getState();
      if (!s || !relativePath) return;
      const i = indexOfPath(s.filteredItems, relativePath);
      openMenuFor(i >= 0 ? s.filteredItems[i] : s.allItems.find((t) => t.relative_path === relativePath), i, btn);
    },
    revealInExplorer: (relativePath: string | undefined) => reveal(relativePath),
    renderPlayerRating: (s: number) => renderPlayerRating(s, ratingHooks()),
    patchAllItemsRating,
    updateTrackRatingBar: (i: number, r: number) => updateTrackRatingBar(i, r, ratingHooks()),
    setRating: (s: number) => setRating(s, ratingHooks()),
    setInlineRating: (i: number, s: number) => setInlineRating(i, s, ratingHooks()),
    loadFavorites: () => void loadFavorites(favHooks()),
    updateFavoriteButtons,
    /** Title/artist changed outside the edit modal: keep the player bar in sync. */
    syncPlayerText(relativePath: string): void {
      const s = getState();
      const t = s && isCurrentTrack(relativePath) ? s.filteredItems[s.currentIndex] : null;
      if (t) setPlayerText(t.title || "", t.artist || "");
    },
    initEditModalRatingEvents: () => initEditModalRatingEvents(editHooks()),
    closeEditModal,
    submitEditModal: () => submitEditModal(editHooks()),
    loadFavoritesOrder: () => loadOrder(FAVORITES_ORDER_KEY),
    saveFavoritesOrder: (paths: string[]) =>
      saveOrder(apiUrl("folderOrder"), FAVORITES_ORDER_KEY, "__favorites__", paths),
    loadFavoritesOrderAsync: (cb: (o: string[]) => void) =>
      loadOrderAsync(apiUrl("folderOrder"), FAVORITES_ORDER_KEY, "__favorites__", cb),
    sortFavoritesByOrder: <T extends { relative_path: string }>(items: T[]) =>
      sortByOrder(items, loadOrder(FAVORITES_ORDER_KEY)),
    folderOrderKey: orderKey,
    loadFolderOrder: (p: string) => loadOrder(orderKey(p)),
    saveFolderOrder: (p: string, paths: string[]) =>
      saveOrder(apiUrl("folderOrder"), orderKey(p), p || "__root__", paths),
    loadFolderOrderAsync: (p: string, cb: (o: string[]) => void) =>
      loadOrderAsync(apiUrl("folderOrder"), orderKey(p), p || "__root__", cb),
    sortByFolderOrder: <T extends { relative_path: string }>(p: string, items: T[]) =>
      sortByOrder(items, loadOrder(orderKey(p))),
  };
}

export type LibraryWiring = ReturnType<typeof createLibraryWiring>;
