/**
 * Track column registry: single source for table header, cells, grid widths,
 * sorting and column picker. New column = one entry here, nothing else.
 */

import { fmtTime } from "./format";
import { _fmtDate, _fmtFileSize } from "./dupeUtils";
import { currentFolderOf, filenameFromPath } from "./pathUtils";

type Esc = (s: unknown) => string;
type Media = "audio" | "video";

/** Cell renderers that need app state (icons, edit flags). */
export interface CellCtx {
  esc: Esc;
  bpmHtml(t: CatalogItem): string;
  ratingHtml(t: CatalogItem): string;
}

export interface TrackColumn {
  id: string;
  label: string;
  /** Label in the video app, if different. */
  videoLabel?: string;
  /** Min width in px. */
  width: number;
  /** Share of remaining space; omitted = fixed width. */
  grow?: number;
  media?: Media;
  align?: "right" | "center";
  /** Tag/filename field for inline edit (`inlineEdit.ts`). */
  editField?: string;
  /** Drop order when space runs out: highest first, 0 = never. */
  prio: number;
  /** Sort value; also display text unless `text`/`html` given. */
  value(t: CatalogItem): string | number;
  text?(t: CatalogItem): string;
  html?(t: CatalogItem, c: CellCtx): string;
}

const pad2 = (n: unknown): string => String(n).padStart(2, "0");
const str = (v: unknown): string => (v ? String(v) : "");
const num = (v: unknown): number => Number(v) || 0;

/** "S01E02", or "" for non-series items. */
export function episodeLabel(t: { season?: number; episode?: number }): string {
  return (t.season || 0) > 0 ? "S" + pad2(t.season) + "E" + pad2(t.episode) : "";
}

/** File extension without dot, upper case. */
export function extensionOf(rp: string): string {
  const name = rp.substring(rp.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.substring(dot + 1).toUpperCase() : "";
}

export const TRACK_COLUMNS: TrackColumn[] = [
  { id: "title", label: "Titel", width: 120, grow: 3, prio: 0, editField: "title", value: (t) => str(t.title) },
  { id: "filename", label: "Dateiname", width: 110, grow: 3, prio: 3, editField: "name", value: (t) => filenameFromPath(t.relative_path) },
  { id: "artist", label: "Interpret", videoLabel: "Serie / Ordner", width: 84, grow: 2, prio: 2, editField: "artist", value: (t) => str(t.artist) },
  { id: "album", label: "Album", width: 84, grow: 2, prio: 8, media: "audio", editField: "album", value: (t) => str(t.album) },
  { id: "genre", label: "Genre", width: 66, grow: 1, prio: 9, media: "audio", editField: "genre", value: (t) => str(t.genre) },
  { id: "year", label: "Jahr", width: 52, prio: 10, media: "audio", editField: "year", value: (t) => str(t.year) },
  { id: "episode", label: "Folge", width: 66, prio: 4, media: "video", value: (t) => num(t.season) * 10000 + num(t.episode), text: episodeLabel },
  { id: "duration", label: "L\u00e4nge", width: 56, prio: 1, align: "right", value: (t) => num(t.duration), text: (t) => (t.duration ? fmtTime(t.duration) : "") },
  { id: "bpm", label: "BPM", width: 60, prio: 6, media: "audio", align: "center", value: (t) => num(t.bpm), html: (t, c) => c.bpmHtml(t) },
  { id: "rating", label: "Bewertung", width: 94, prio: 5, media: "audio", value: (t) => num(t.rating), html: (t, c) => c.ratingHtml(t) },
  { id: "folder", label: "Ordner", width: 120, grow: 2, prio: 7, value: (t) => currentFolderOf(t) },
  { id: "ext", label: "Endung", width: 62, prio: 11, value: (t) => extensionOf(t.relative_path) },
  { id: "size", label: "Gr\u00f6\u00dfe", width: 76, prio: 12, align: "right", value: (t) => num(t.file_size), text: (t) => _fmtFileSize(t.file_size) },
  { id: "bitrate", label: "Bitrate", width: 78, prio: 13, align: "right", value: (t) => num(t.bitrate), text: (t) => (t.bitrate ? t.bitrate + "\u00a0kbps" : "") },
  { id: "samplerate", label: "Hz", width: 78, prio: 14, media: "audio", align: "right", value: (t) => num(t.sample_rate), text: (t) => (t.sample_rate ? String(t.sample_rate / 1000).replace(".", ",") + "\u00a0kHz" : "") },
  { id: "language", label: "Sprache", width: 66, prio: 9, media: "video", value: (t) => str(t.language).toUpperCase() },
  { id: "subtitle", label: "Untertitel", width: 78, prio: 10, media: "video", value: (t) => str(t.subtitle_language).toUpperCase() },
  { id: "added", label: "Hinzugef\u00fcgt", width: 92, prio: 11, value: (t) => num(t.added_at), text: (t) => _fmtDate(t.added_at) },
  { id: "mtime", label: "Ge\u00e4ndert", width: 92, prio: 12, value: (t) => num(t.mtime), text: (t) => _fmtDate(t.mtime) },
];

const DEFAULT_IDS: Record<Media, string[]> = {
  audio: ["title", "artist", "album", "genre", "duration", "bpm", "rating"],
  video: ["title", "artist", "episode", "duration", "size", "added"],
};
const STORAGE_KEY = "ht-columns";

const mediaOf = (isVideo: boolean): Media => (isVideo ? "video" : "audio");

export function columnById(id: string): TrackColumn | undefined {
  return TRACK_COLUMNS.find((c) => c.id === id);
}

export function columnLabel(c: TrackColumn, isVideo: boolean): string {
  return (isVideo && c.videoLabel) || c.label;
}

/** Columns that exist for the media type. */
export function availableColumns(isVideo: boolean): TrackColumn[] {
  return TRACK_COLUMNS.filter((c) => !c.media || c.media === mediaOf(isVideo));
}

/** Chosen column ids in the user's order; title always included. */
export function selectedColumnIds(isVideo: boolean): string[] {
  let ids: unknown = null;
  try {
    ids = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
  } catch {
    /* corrupt / private mode */
  }
  const chosen = Array.isArray(ids) ? (ids as string[]) : DEFAULT_IDS[mediaOf(isVideo)];
  const known = availableColumns(isVideo);
  const out = Array.from(new Set(chosen)).filter((id) => known.some((c) => c.id === id));
  return known.filter((c) => c.prio === 0 && !out.includes(c.id)).map((c) => c.id).concat(out);
}

function saveColumnIds(ids: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    /* quota / private mode */
  }
}

export function setColumnSelected(id: string, on: boolean, isVideo: boolean): void {
  const ids = selectedColumnIds(isVideo).filter((x) => x !== id);
  saveColumnIds(on ? ids.concat(id) : ids);
}

/** Put chosen column `id` before/after `targetId`; unknown/unchosen `id`: no-op. */
export function moveColumn(id: string, targetId: string, after: boolean, isVideo: boolean): void {
  const ids = selectedColumnIds(isVideo);
  if (id === targetId || !ids.includes(id)) return;
  const rest = ids.filter((x) => x !== id);
  // Filename may show without being chosen (edit mode): sits right after title.
  const known = rest.includes(targetId);
  const at = rest.indexOf(known ? targetId : "title");
  if (at < 0) return;
  rest.splice(at + (after || !known ? 1 : 0), 0, id);
  saveColumnIds(rest);
}

export function resetColumns(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode */
  }
}

/** Chosen columns; `withFilename` adds the filename (rename needs a cell). */
export function chosenColumns(isVideo: boolean, withFilename: boolean): TrackColumn[] {
  const ids = selectedColumnIds(isVideo);
  if (withFilename && !ids.includes("filename")) ids.splice(ids.indexOf("title") + 1, 0, "filename");
  return ids.map((id) => columnById(id)!);
}

export const COLUMN_GAP = 10;

/** Drop least important columns until min widths fit into `space` px. `space <= 0` = unknown, keep all. */
export function fitColumns(cols: TrackColumn[], space: number): TrackColumn[] {
  if (space <= 0) return cols;
  const out = cols.slice();
  const need = (): number => out.reduce((sum, c) => sum + c.width + COLUMN_GAP, 0);
  while (need() > space) {
    let worst = -1;
    out.forEach((c, i) => {
      if (c.prio > 0 && (worst < 0 || c.prio >= out[worst].prio)) worst = i;
    });
    if (worst < 0) break;
    out.splice(worst, 1);
  }
  return out;
}

export function columnTracks(cols: TrackColumn[]): string {
  return cols.map((c) => (c.grow ? "minmax(0, " + c.grow + "fr)" : c.width + "px")).join(" ");
}

export function columnText(c: TrackColumn, t: CatalogItem): string {
  return c.text ? c.text(t) : String(c.value(t));
}

/* ── Sorting ── */

export interface SortSpec {
  id: string;
  desc: boolean;
}

/** `"album:desc"` -> `{id:"album", desc:true}`. */
export function parseSort(value: string): SortSpec {
  const [id, dir] = (value || "").split(":");
  return { id, desc: dir === "desc" };
}

/** Next `#sort-field` value after clicking header `id`: asc, desc, then playlist order if there is one. */
export function nextSort(current: string, id: string, hasCustomOrder: boolean): string {
  const s = parseSort(current);
  if (s.id !== id) return id;
  if (!s.desc) return id + ":desc";
  return hasCustomOrder ? "custom" : id;
}

/** Compare by column value; empty/0 always last, independent of direction. */
export function compareByColumn(c: TrackColumn, desc: boolean, a: CatalogItem, b: CatalogItem): number {
  const va = c.value(a);
  const vb = c.value(b);
  if (!va || !vb) return va ? -1 : vb ? 1 : 0;
  const d =
    typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true });
  return desc ? -d : d;
}

/** Header sorts can use values without an `<option>`: add one so `select.value = v` sticks. */
export function ensureSortOption(select: HTMLSelectElement, value: string, isVideo = false): void {
  if (Array.from(select.options || []).some((o) => o.value === value)) return;
  const s = parseSort(value);
  const col = columnById(s.id);
  if (!col) return;
  const opt = document.createElement("option");
  opt.value = value;
  opt.textContent = columnLabel(col, isVideo) + (s.desc ? " absteigend" : " aufsteigend");
  select.appendChild(opt);
}

/* ── Header ── */

export function tableHeaderHtml(
  cols: TrackColumn[],
  o: { isVideo: boolean; sort: string; icChevron: string }
): string {
  const s = parseSort(o.sort);
  const cells = cols
    .map((c) => {
      const on = s.id === c.id;
      const cls = "th" + (c.align ? " cell-" + c.align : "") + (on ? " is-sorted" + (s.desc ? " is-desc" : "") : "");
      const label = columnLabel(c, o.isVideo);
      return (
        '<button type="button" class="' + cls + '" data-col-id="' + c.id + '" data-sort="' + c.id +
        '" title="Nach ' + label + ' sortieren, ziehen zum Verschieben">' +
        "<span>" + label + "</span>" + (on ? '<span class="th-dir">' + o.icChevron + "</span>" : "") + "</button>"
      );
    })
    .join("");
  return "<span></span><span></span>" + cells + "<span></span>";
}
