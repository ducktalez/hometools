/**
 * Track list layout: one computed object drives table header, rows, grid
 * widths and render guard. Every view (folder, playlist, favorites, search)
 * renders from it.
 */

import { rowActions, type ActionEnv, type TrackAction } from "./trackActions";
import { displayFlags } from "./displaySettings";
import { editFlags, toolFlag } from "./editSettings";
import { getState } from "./stateBridge";
import { chosenColumns, COLUMN_GAP, columnTracks, fitColumns, selectedColumnIds, type TrackColumn } from "./trackColumns";

/** Must match `--act-btn` / `--stars-w` in styles/trackList.css. */
const BTN_W = 32;
const STARS_W = 92;
const NUM_W = 48;
const THUMB_W = 34;
const ROW_PAD = 24;
/** Below: only kebab in row; same value as media query in styles/trackList.css. */
export const NARROW_PX = 720;

export interface TrackLayout {
  table: boolean;
  /** Visible columns (table only, else empty). */
  cols: TrackColumn[];
  displayBtns: TrackAction[];
  editBtns: TrackAction[];
  /** Clickable stars in the tools area (no rating column visible). */
  tailRating: boolean;
  /** Stars / cells editable. */
  editRating: boolean;
  editTags: boolean;
  editName: boolean;
  editBpm: boolean;
  /** Folder path in subtitle: column "folder" chosen (detail view) or search. */
  showFolder: boolean;
  /** Duplicate badge; its delete button only with active delete tool. */
  dupes: boolean;
  dupeDelete: boolean;
  /** `grid-template-columns` for header + rows (table only). */
  template: string;
}

export interface LayoutInput {
  env: ActionEnv;
  table: boolean;
  /** Track view width in px; 0 = unknown. */
  width: number;
  showFolder?: boolean;
  dupes?: boolean;
}

export function computeLayout(o: LayoutInput): TrackLayout {
  const { env, table, width } = o;
  const e = env.edit;
  const narrow = width > 0 && width < NARROW_PX;
  const displayBtns = narrow ? [] : rowActions("display", env);
  const editBtns = narrow ? [] : rowActions("edit", env);
  const editRating = e.active && e.ratings && env.metadataEdit;
  const editTags = e.active && e.metadata && env.metadataEdit;
  const editName = editTags && !env.isVideo;

  const btnTail = (displayBtns.length + editBtns.length + 1) * BTN_W;
  let tail = btnTail;
  let tailRating = editRating && !narrow;
  let cols: TrackColumn[] = [];
  if (table) {
    const wanted = chosenColumns(env.isVideo, editName);
    const fixed = NUM_W + THUMB_W + ROW_PAD + 3 * COLUMN_GAP;
    const fit = (extra: number): TrackColumn[] => fitColumns(wanted, width > 0 ? width - fixed - extra : 0);
    cols = fit(btnTail);
    // Rating column dropped -> stars move to tail and need that space.
    if (tailRating && !cols.some((c) => c.id === "rating")) {
      tail = btnTail + STARS_W;
      cols = fit(tail).filter((c) => c.id !== "rating");
    } else tailRating = false;
  }
  return {
    table,
    cols,
    displayBtns,
    editBtns,
    tailRating,
    editRating,
    editTags,
    editName,
    editBpm: e.active && e.bpm && env.metadataEdit && !env.isVideo,
    showFolder: !!o.showFolder,
    dupes: !!o.dupes,
    dupeDelete: !!o.dupes && e.active && e.remove,
    template: table ? NUM_W + "px " + THUMB_W + "px " + columnTracks(cols) + " " + tail + "px" : "",
  };
}

/** Fingerprint of everything the layout bakes into row HTML. */
export function layoutKey(l: TrackLayout): string {
  const flags = [l.table, l.tailRating, l.editRating, l.editTags, l.editName, l.editBpm, l.showFolder, l.dupes, l.dupeDelete];
  return [
    flags.map((b) => (b ? "1" : "0")).join(""),
    l.cols.map((c) => c.id).join(","),
    l.displayBtns.concat(l.editBtns).map((a) => a.id).join(","),
  ].join("|");
}

/* ── App-wide current layout ── */

export interface LayoutSource {
  isVideo: boolean;
  metadataEdit: boolean;
  playlists: boolean;
  manualPlaylist(): boolean;
  table(): boolean;
  width(): number;
}

let _src: LayoutSource = {
  isVideo: false,
  metadataEdit: false,
  playlists: false,
  manualPlaylist: () => false,
  table: () => false,
  width: () => 0,
};

export function initTrackLayout(src: LayoutSource): void {
  _src = src;
}

/** Which actions exist right now (settings + view). */
export function actionEnv(): ActionEnv {
  return {
    isVideo: _src.isVideo,
    metadataEdit: _src.metadataEdit,
    playlists: _src.playlists,
    manualPlaylist: _src.manualPlaylist(),
    display: displayFlags(),
    edit: editFlags(),
  };
}

export function trackLayout(): TrackLayout {
  const table = _src.table();
  return computeLayout({
    env: actionEnv(),
    table,
    width: _src.width(),
    showFolder: !!getState()?.globalSearchActive || (!table && selectedColumnIds(_src.isVideo).includes("folder")),
    dupes: toolFlag("duplicates"),
  });
}
