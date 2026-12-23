/**
 * Track row HTML: ONE row template for every track list (folder, playlist,
 * favorites, search results; list and table view; audio and video).
 * Row = [num][thumb][info | column cells][tail: tools + actions].
 * Buttons come from `trackActions.ts`, columns from `trackColumns.ts`.
 */

import { needsConversion } from "./pathUtils";
import { REMOVED_LABEL, type RemovedRow } from "./removedItems";
import { actionButtonHtml, type ActionIcons } from "./trackActions";
import { columnText, episodeLabel, type CellCtx, type TrackColumn } from "./trackColumns";
import type { TrackLayout } from "./trackLayout";

type Esc = (s: unknown) => string;

export interface TrackRowCtx {
  escHtml: Esc;
  fmtTime: (sec: number) => string;
  layout: TrackLayout;
  currentIndex: number;
  isVideoMode: boolean;
  bpmMin: number;
  bpmMax: number;
  dupePaths: { has(p: string): boolean } | null;
  dupeSafety: Record<string, boolean> | null;
  filePlaceholder: string;
  ic: ActionIcons & { folderPlay: string; dots: string; bolt: string };
  renderBpmPill(bpm: number | undefined, min: number, max: number, opts: Record<string, unknown>): string;
  renderInlineRating(t: CatalogItem, editable: boolean): string;
}

type RowItem = RemovedRow & { _missing?: boolean; _debugReason?: string; _hiddenShown?: boolean };

const pad2 = (n: unknown) => String(n).padStart(2, "0");
const ratingBarHtml = (r: number | undefined) =>
  r && r > 0 ? '<div class="rating-bar" style="width:' + (r / 5) * 100 + '%"></div>' : "";

/** Attributes for an inline-editable cell; slow second click opens it. */
function editCell(t: CatalogItem, field: string | undefined, c: TrackRowCtx): { cls: string; attrs: string } {
  const l = c.layout;
  if (!field || !(field === "name" ? l.editName : l.editTags)) return { cls: "", attrs: "" };
  return {
    cls: " inline-editable",
    attrs: ' data-field="' + field + '" data-relative-path="' + c.escHtml(t.relative_path || "") + '"',
  };
}

function dupeBadgeHtml(t: CatalogItem, c: TrackRowCtx): string {
  if (!c.dupePaths || !c.dupePaths.has(t.relative_path)) return "";
  if (!c.layout.dupeDelete) return '<span class="dupe-badge" title="Duplikat erkannt">Duplikat</span>';
  const safe = !!c.dupeSafety && !!c.dupeSafety[t.relative_path];
  const title = safe
    ? "Duplikat l\u00f6schen (Gr\u00f6\u00dfe + L\u00e4nge nahezu identisch)"
    : "Duplikat l\u00f6schen \u2014 Vorsicht: Gr\u00f6\u00dfe oder L\u00e4nge weicht ab!";
  return (
    '<span class="dupe-badge" title="Duplikat erkannt">Duplikat' +
    '<button type="button" class="track-delete-btn track-delete-btn--' + (safe ? "safe" : "warn") +
    '" data-act="delete" title="' + title + '">' + c.ic.trash + "</button></span>"
  );
}

function titleHtml(t: CatalogItem, c: TrackRowCtx): string {
  const e = editCell(t, "title", c);
  const convert = needsConversion(t.relative_path)
    ? '<span class="convert-badge" title="Wird on-the-fly konvertiert">' + c.ic.bolt + "</span>"
    : "";
  return (
    '<span class="track-title-text' + e.cls + '"' + e.attrs + ">" + c.escHtml(t.title) + "</span>" + convert + dupeBadgeHtml(t, c)
  );
}

function bpmHtml(t: CatalogItem, c: TrackRowCtx): string {
  return c.renderBpmPill(t.bpm, c.bpmMin, c.bpmMax, { relativePath: t.relative_path, calcEnabled: c.layout.editBpm });
}

function columnCellHtml(col: TrackColumn, t: CatalogItem, c: TrackRowCtx, cc: CellCtx): string {
  const align = col.align ? " cell-" + col.align : "";
  if (col.id === "title") return '<div class="track-cell track-title">' + titleHtml(t, c) + "</div>";
  if (col.html) return '<span class="track-cell col-' + col.id + align + '">' + col.html(t, cc) + "</span>";
  const text = c.escHtml(columnText(col, t));
  const e = editCell(t, col.editField, c);
  return '<span class="track-cell col-' + col.id + align + e.cls + '"' + e.attrs + ' title="' + text + '">' + text + "</span>";
}

function infoHtml(t: CatalogItem, c: TrackRowCtx): string {
  const esc = c.escHtml;
  const e = editCell(t, "artist", c);
  const rp = t.relative_path || "";
  const folder = c.layout.showFolder ? rp.substring(0, Math.max(0, rp.lastIndexOf("/"))) : "";
  const sub = t.artist || (folder ? "" : rp);
  return (
    '<div class="track-info"><div class="track-title">' + titleHtml(t, c) + "</div>" +
    '<div class="track-sub"><span class="track-artist' + e.cls + '"' + e.attrs + ">" + esc(sub) + "</span>" +
    (folder ? '<span class="search-result-folder">' + esc(folder) + "</span>" : "") +
    "</div></div>" +
    '<span class="track-meta">' + (c.isVideoMode ? "" : bpmHtml(t, c)) +
    '<span class="track-duration-cell">' + (t.duration ? c.fmtTime(t.duration) : "") + "</span></span>"
  );
}

/** Right edge, same in every view: edit tools, then standard actions, then kebab. */
function tailHtml(t: CatalogItem, c: TrackRowCtx): string {
  const l = c.layout;
  const btns = (list: TrackLayout["editBtns"]): string => list.map((a) => actionButtonHtml(a, t, c.ic, c.escHtml)).join("");
  return (
    '<span class="track-tail"><span class="track-tools">' +
    (l.tailRating ? c.renderInlineRating(t, true) : "") + btns(l.editBtns) +
    '</span><span class="track-actions">' + btns(l.displayBtns) +
    '<button type="button" class="track-act-btn track-kebab-btn" title="Mehr Optionen">' + c.ic.dots + "</button></span></span>"
  );
}

/** Non-playable row (episode gap / removed / debug): no buttons. */
function passiveRowHtml(cls: string, num: string, t: RowItem, c: TrackRowCtx, extra: string): string {
  const esc = c.escHtml;
  return (
    '<li class="track-item ' + cls + '" aria-disabled="true">' +
    '<span class="track-num"><span class="num-text">' + num + "</span></span>" +
    '<div class="thumb-wrap track-thumb-wrap">' +
    '<img class="track-thumb" src="' + esc(t.thumbnail_url || c.filePlaceholder) + '" alt="" loading="lazy">' +
    ratingBarHtml(t.rating) + "</div>" +
    '<div class="track-info"><div class="track-title">' + esc(t.title) + "</div>" +
    '<div class="track-artist">' + esc(t.artist || t.relative_path) + "</div>" + extra
  );
}

/** One `<li>` for item `t` at real index `idx`. */
export function trackRowHtml(t: RowItem, idx: number, c: TrackRowCtx): string {
  const esc = c.escHtml;
  if (t._missing) {
    const seLabel = "S" + pad2(t.season) + "E" + pad2(t.episode);
    return (
      '<li class="track-item missing-episode" aria-disabled="true">' +
      '<span class="track-num"><span class="num-text">' + seLabel + "</span></span>" +
      '<div class="track-info"><div class="track-title">Folge fehlt</div>' +
      '<div class="track-artist">' + seLabel + " \u2014 nicht in der Bibliothek</div></div></li>"
    );
  }
  if (t._removed) {
    return (
      passiveRowHtml("removed-item", "\u00b7", t, c, "") +
      '</div><div class="removed-overlay"><span>' + REMOVED_LABEL[t._removed] + "</span></div></li>"
    );
  }
  if (t._debugReason) {
    return passiveRowHtml("debug-filtered", "\u00b7", t, c, '<div class="debug-reason">' + esc(t._debugReason) + "</div></div></li>");
  }

  const extraCls = (idx === c.currentIndex ? " active" : "") + (t._hiddenShown ? " track-item--hidden-shown" : "");
  const cc: CellCtx = {
    esc,
    bpmHtml: (x) => bpmHtml(x, c),
    ratingHtml: (x) => c.renderInlineRating(x, c.layout.editRating),
  };
  return (
    '<li class="track-item' + extraCls + '" data-index="' + idx + '">' +
    '<span class="track-num"><span class="num-text">' + (episodeLabel(t) || String(idx + 1)) + "</span></span>" +
    '<div class="thumb-wrap track-thumb-wrap" data-preview-path="' + esc(t.relative_path || "") + '">' +
    '<img class="track-thumb" src="' + esc(t.thumbnail_url || c.filePlaceholder) + '" alt="" loading="lazy">' +
    '<button type="button" class="track-play-btn" title="Abspielen">' + c.ic.folderPlay + "</button>" +
    ratingBarHtml(t.rating) + "</div>" +
    (c.layout.table ? c.layout.cols.map((col) => columnCellHtml(col, t, c, cc)).join("") : infoHtml(t, c)) +
    tailHtml(t, c) +
    "</li>"
  );
}

/** Concatenated rows for `items[from..to)`; `realIdxMap[i]` = real index. */
export function trackRowsHtml(
  items: RowItem[],
  realIdxMap: number[],
  from: number,
  to: number,
  c: TrackRowCtx
): string {
  let html = "";
  for (let i = from; i < to; i++) html += trackRowHtml(items[i], realIdxMap[i], c);
  return html;
}

export interface FolderMatch {
  path: string;
  name: string;
  displayName?: string;
  count: number;
  thumbnail_url?: string;
}

/** Inner HTML of a search "folder" row. */
export function searchFolderRowHtml(fm: FolderMatch, esc: Esc, filePlaceholder: string, icFolderPlay: string): string {
  const thumbSrc = fm.thumbnail_url || filePlaceholder;
  const slash = fm.path.lastIndexOf("/");
  const parentDir = slash > 0 ? fm.path.substring(0, slash) : "";
  return (
    '<span class="track-num">' + icFolderPlay + "</span>" +
    '<div class="track-thumb-wrap"><img class="track-thumb" src="' + esc(thumbSrc) + '" loading="lazy"></div>' +
    '<div class="track-info">' +
    '<div class="track-title">' + esc(fm.displayName || fm.name) +
    ' <span class="search-folder-count">(' + fm.count + ")</span></div>" +
    '<div class="track-artist">Ordner</div>' +
    (parentDir ? '<div class="search-result-folder">' + esc(parentDir) + "</div>" : "") +
    "</div>"
  );
}
