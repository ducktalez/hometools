/**
 * Search/filter/track-list hook wiring. Replaces the hook-builder glue formerly
 * filter popover, windowed rendering, row select, player-bar nav/actions,
 * (thunk, resolved per call, so declaration order in the app closure does
 * not matter).
 */

import type { RemovedRow } from "./removedItems";
import { getState } from "./stateBridge";
import { getDom } from "./dom";
import { globalSearch, exitGlobalSearch, searchFolderRows, type SearchViewHooks } from "./searchView";
import { updateFilterChips, applyFilter, computeFilteredItems, type FilterApplyHooks } from "./filterApply";
import {
  renderFilterPopoverBody,
  closeFilterPopover,
  toggleFilterPopover,
  type FilterPopoverHooks,
} from "./filterPopoverUi";
import {
  stopRenderObserver,
  appendTrackBatch,
  ensureRenderedTo,
  markActive,
  startWindowedRender,
  type RenderWindowHooks,
} from "./trackRenderWindow";
import { selectTrackRow } from "./rowSelect";
import { jumpToCurrentTrack, updatePlayerBarActions, type JumpHooks, type PlayerBarActionsHooks } from "./playerNav";
import { wireTrackListDelegation, type TrackListHooks } from "./trackListDelegation";
import { beginInlineEdit, saveInlineTableEdit } from "./inlineEdit";
import { collectGenres } from "./catalogQuery";
import { destroyPlaylistDragDrop } from "./playlistDragDrop";
import { trackLayout } from "./trackLayout";
import type { TrackRowCtx } from "./trackRows";

export interface SearchFilterCfg {
  filePlaceholder: string;
  icons: TrackRowCtx["ic"] & { filter: string; eye: string; starFilled: string; starEmpty: string };
  debugFilter: boolean;
  batchSize: number;
  isVideoMode: boolean;
  playlistsEnabled: boolean;
  bpmMin: number;
  bpmMax: number;
}

/** app closure functions/values the wiring still needs. */
export interface SearchFilterDeps {
  effectiveThreshold(): number;
  showHidden(): boolean;
  viewMode(): string;
  getFilter: FilterApplyHooks["getFilter"];
  setFilter: FilterPopoverHooks["setFilter"];
  locallyDeleted: FilterApplyHooks["locallyDeleted"];
  esc: SearchViewHooks["esc"];
  fmtTime(sec: number): string;
  toast(msg: string): void;
  currentDupeIndex(): { paths?: unknown; safety?: unknown } | null;
  renderBpmPill: TrackRowCtx["renderBpmPill"];
  renderInlineRating: TrackRowCtx["renderInlineRating"];
  showFolderView: SearchViewHooks["showFolderView"];
  showPlaylist: JumpHooks["showPlaylist"];
  enterTrackListView: SearchViewHooks["enterTrackListView"];
  contentsAt(path: string): { files: CatalogItem[] };
  itemsUnder: JumpHooks["itemsUnder"];
  renderTracks: FilterApplyHooks["renderTracks"];
  updateFavoriteButtons(): void;
  updateAllDownloadButtons(): void;
  updateQueueButtons(): void;
  initPlaylistDragDrop(): void;
  renderFilterPopoverBody(): void;
  routerUpdate(): void;
  openTrackCtxMenu: PlayerBarActionsHooks["openTrackCtxMenu"];
  setInlineRating: TrackListHooks["setInlineRating"];
  runAction: TrackListHooks["runAction"];
  openTrackMenu: TrackListHooks["openTrackMenu"];
  playTrack: TrackListHooks["playTrack"];
  renameFile(relativePath: string, newName: string): Promise<string | null>;
  /** Tags of a track were changed inline. */
  onTagsSaved(relativePath: string): void;
}

/** Virtual lists and search hits keep their given order for sort "Reihenfolge". */
export function hasOwnOrder(): boolean {
  const st = getState();
  return !!st && (!!st.currentPlaylistId || st.globalSearchActive);
}

export function createSearchFilterWiring(cfg: SearchFilterCfg, deps: () => SearchFilterDeps) {
  const el = (k: keyof ReturnType<typeof getDom>) => getDom()[k] as HTMLElement;
  const input = () => el("searchInput") as HTMLInputElement;
  const sortSel = () => el("sortField") as HTMLInputElement;

  const searchHooks = (): SearchViewHooks => {
    const d = deps();
    return {
      effectiveThreshold: d.effectiveThreshold,
      showHidden: d.showHidden,
      esc: d.esc,
      filePlaceholder: cfg.filePlaceholder,
      icFolderPlay: cfg.icons.folderPlay,
      enterTrackListView: d.enterTrackListView,
      showFolderView: d.showFolderView,
    };
  };

  const filterApplyHooks = (): FilterApplyHooks => {
    const d = deps();
    return {
      combinedBtn: () => el("filterCombinedBtn"),
      hiddenBtn: () => el("filterHiddenBtn"),
      getFilter: d.getFilter,
      icFilter: cfg.icons.filter,
      icEye: cfg.icons.eye,
      effectiveThreshold: d.effectiveThreshold,
      showHidden: d.showHidden,
      refreshOpenPopover: () => {
        if (document.getElementById("ht-filter-popover")) d.renderFilterPopoverBody();
      },
      searchValue: () => input().value,
      sortValue: () => sortSel().value,
      locallyDeleted: d.locallyDeleted,
      debugFilter: cfg.debugFilter,
      justRatedPath: () => getState()?.justRatedPath ?? null,
      savedFavorites: () => getState()?.savedFavorites ?? {},
      hasCustomPlaylist: () => hasOwnOrder(),
      renderTracks: d.renderTracks,
    };
  };

  const popoverHooks = (): FilterPopoverHooks => {
    const d = deps();
    return {
      genres: () => collectGenres(getState()?.playlistItems ?? []),
      getFilter: d.getFilter,
      setFilter: d.setFilter,
      icons: { starFilled: cfg.icons.starFilled, starEmpty: cfg.icons.starEmpty },
      esc: d.esc,
      onChange: () => {
        updateFilterChips(filterApplyHooks());
        applyFilterW();
        d.routerUpdate();
      },
    };
  };

  const renderWindowHooks = (): RenderWindowHooks => {
    const d = deps();
    return {
      trackList: () => el("trackList"),
      batchSize: cfg.batchSize,
      rowCtx: () => {
        const layout = trackLayout();
        const dupe = (layout.dupes && d.currentDupeIndex()) || {};
        return {
          escHtml: d.esc,
          fmtTime: d.fmtTime,
          layout,
          currentIndex: getState()?.currentIndex ?? -1,
          isVideoMode: cfg.isVideoMode,
          bpmMin: cfg.bpmMin,
          bpmMax: cfg.bpmMax,
          dupePaths: (dupe.paths as TrackRowCtx["dupePaths"]) || null,
          dupeSafety: (dupe.safety as TrackRowCtx["dupeSafety"]) || null,
          filePlaceholder: cfg.filePlaceholder,
          ic: cfg.icons,
          renderBpmPill: d.renderBpmPill,
          renderInlineRating: d.renderInlineRating,
        };
      },
      decorateRows: () => {
        d.updateFavoriteButtons();
        d.updateAllDownloadButtons();
        d.updateQueueButtons();
      },
      maybeInitPlaylistDragDrop: () => {
        const st = getState();
        // Dragging only makes sense while rows show the stored order.
        const ordered = !!st && !st.globalSearchActive && sortSel().value === "custom";
        if (cfg.playlistsEnabled && ordered && st.inPlaylist && st.currentPlaylistId && d.viewMode() === "list") {
          d.initPlaylistDragDrop();
        } else destroyPlaylistDragDrop();
      },
      wireDelegation: wireDelegation,
    };
  };

  function markActiveW(): void {
    markActive(renderWindowHooks());
  }

  function wireDelegation(): void {
    const d = deps();
    wireTrackListDelegation(el("trackList"), {
      setInlineRating: d.setInlineRating,
      runAction: d.runAction,
      openTrackMenu: d.openTrackMenu,
      playTrack: d.playTrack,
      selectTrackRow: (idx) => selectTrackRow(el("trackList"), idx),
      beginInlineEdit: (e) => beginInlineEdit(e),
      saveInlineTableEdit: (e) => saveInlineTableEdit(e, inlineHooks()),
    });
  }

  const inlineHooks = () => {
    const d = deps();
    return { toast: d.toast, renameFile: d.renameFile, onTagsSaved: d.onTagsSaved };
  };

  const applyFilterW = (force?: boolean): void => applyFilter(force, filterApplyHooks());

  const updatePlayerBarActionsW = (): void => {
    const d = deps();
    updatePlayerBarActions({
      container: () => el("playerBarActions"),
      esc: d.esc,
      icDots: cfg.icons.dots,
      openTrackCtxMenu: d.openTrackCtxMenu,
    });
  };

  return {
    globalSearch: (needle: string) => globalSearch(needle, searchHooks()),
    exitGlobalSearch: () => exitGlobalSearch(searchHooks()),
    updateFilterChips: () => updateFilterChips(filterApplyHooks()),
    applyFilter: applyFilterW,
    /** Same list `renderTracks` stores in `filteredItems` (debug-dimmed rows + placeholders excluded). */
    computeFiltered: (): CatalogItem[] =>
      computeFilteredItems(filterApplyHooks()).filter(
        (t) => !(t as { _debugReason?: string })._debugReason && !(t as RemovedRow)._removed
      ),
    renderFilterPopoverBody: () => renderFilterPopoverBody(popoverHooks()),
    closeFilterPopover,
    toggleFilterPopover: (btn: HTMLElement) => toggleFilterPopover(btn, popoverHooks()),
    stopRenderObserver: () => stopRenderObserver(renderWindowHooks()),
    appendTrackBatch: () => appendTrackBatch(renderWindowHooks()),
    ensureRenderedTo: (idx: number) => ensureRenderedTo(idx, renderWindowHooks()),
    markActive: markActiveW,
    /** Episode gaps only make sense for a complete list, not for search hits. */
    startWindowedRender: (tracks: CatalogItem[]) =>
      startWindowedRender(tracks, renderWindowHooks(), !getState()?.globalSearchActive),
    searchFolderRows: () => searchFolderRows(input().value, searchHooks()),
    selectTrackRow: (idx: number) => selectTrackRow(el("trackList"), idx),
    jumpToCurrentTrack: () => {
      const d = deps();
      jumpToCurrentTrack({
        ensureRenderedTo: (i) => ensureRenderedTo(i, renderWindowHooks()),
        markActive: markActiveW,
        itemsUnder: d.itemsUnder,
        showPlaylist: d.showPlaylist,
      });
    },
    updatePlayerBarActions: updatePlayerBarActionsW,
    wireTrackListDelegation: wireDelegation,
    saveInlineTableEdit: (e: HTMLElement) => saveInlineTableEdit(e, inlineHooks()),
  };
}

export type SearchFilterWiring = ReturnType<typeof createSearchFilterWiring>;
