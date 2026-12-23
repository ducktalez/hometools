/**
 * Table inline edit (tools mode). Cells are not editable by default;
 * `beginInlineEdit` (Explorer-style slow second click) turns one cell
 * editable, `saveInlineTableEdit` (blur/Enter) writes + locks it again.
 * Field `name` = filename stem: rename via `renameFile` (extension kept).
 * Other fields (`title`, `artist`, `album`, `genre`, `year`) = tag write (`metadataSave.ts`).
 * Reverts cell on error or Escape-cancel. State via `htState`.
 */

import { getState } from "./stateBridge";
import { filenameFromPath } from "./pathUtils";
import { fieldError, saveTags, type TagField } from "./metadataSave";

export interface InlineEditHooks {
  toast(msg: string): void;
  /** Rename file in place; resolves new relative path or null. */
  renameFile?(relativePath: string, newName: string): Promise<string | null>;
  /** Tags written: sync player bar + catalog cache. */
  onTagsSaved?(relativePath: string): void;
}

/** Explorer-style delay: second click must come after this, edit starts after it. */
export const SLOW_CLICK_MS = 500;

/** Collapse whitespace runs and trim (cell text -> value). */
export function normalizeCellText(s: string | null): string {
  return (s || "").replace(/\s+/g, " ").trim();
}

/** Extension incl. dot (`""` if none) of a relative path's filename. */
export function fileExt(rp: string): string {
  const name = rp.substring(rp.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.substring(dot) : "";
}

type Rec = Record<string, unknown>;

function findItem(rp: string): Rec | undefined {
  const st = getState();
  if (!st) return undefined;
  const m = (it: CatalogItem) => it.relative_path === rp;
  return (st.filteredItems.find(m) || (st.allItems || []).find(m)) as Rec | undefined;
}

/** Editable value of `field` for item `t`. */
export function editValue(field: string, t: Rec | undefined, rp: string): string {
  if (field === "name") return filenameFromPath(rp);
  return t ? String(t[field] || "") : "";
}

/** Show `text` in the locked cell; subtitle row falls back to the path (mirrors `trackRowHtml`). */
function show(cell: HTMLElement, text: string, rp: string): void {
  cell.textContent = text || (cell.classList?.contains("track-artist") ? rp : "");
  if (cell.title) cell.title = text;
}

function lock(cell: HTMLElement): void {
  if (typeof cell.removeAttribute === "function") cell.removeAttribute("contenteditable");
  cell.scrollLeft = 0; // caret scrolled long text
}

/** Make `cell` editable, fill with raw value, focus + select all. */
export function beginInlineEdit(cell: HTMLElement): void {
  const field = cell.dataset.field;
  const rp = cell.dataset.relativePath;
  if (!field || !rp || cell.isContentEditable) return;
  cell.dataset.shown = cell.textContent || "";
  cell.textContent = editValue(field, findItem(rp), rp);
  cell.setAttribute("contenteditable", "true");
  cell.setAttribute("spellcheck", "false");
  cell.focus();
  const sel = window.getSelection();
  if (sel) {
    const range = document.createRange();
    range.selectNodeContents(cell);
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

/** Point row's path-bearing data attributes at `newPath` after rename. */
function retargetRow(cell: HTMLElement, oldPath: string, newPath: string): void {
  const row = typeof cell.closest === "function" ? cell.closest(".track-item") : null;
  if (!row) return;
  row.querySelectorAll<HTMLElement>("[data-relative-path]").forEach((el) => {
    if (el.dataset.relativePath === oldPath) el.dataset.relativePath = newPath;
  });
  row.querySelectorAll<HTMLElement>("[data-preview-path]").forEach((el) => {
    if (el.dataset.previewPath === oldPath) el.dataset.previewPath = newPath;
  });
  const t = findItem(newPath);
  const dl = row.querySelector<HTMLElement>(".track-dl-btn");
  if (dl && t) dl.dataset.streamUrl = String(t.stream_url || "");
}

export function saveInlineTableEdit(editable: HTMLElement, h: InlineEditHooks): void {
  const field = editable.dataset.field;
  const rp = editable.dataset.relativePath;
  if (!field || !rp) return;
  lock(editable);
  const cancelled = editable.dataset.cancelled === "1";
  delete editable.dataset.cancelled;
  const t = findItem(rp);
  const oldVal = editValue(field, t, rp);
  const newVal = normalizeCellText(editable.textContent);
  const shown = editable.dataset.shown;
  delete editable.dataset.shown;
  const revert = () => {
    if (shown !== undefined) editable.textContent = shown;
    else show(editable, oldVal, rp);
  };
  if (cancelled || newVal === oldVal) {
    revert();
    return;
  }
  const err = fieldError(field, newVal);
  if (err) {
    revert();
    h.toast(err);
    return;
  }
  if (field === "name") {
    if (!h.renameFile) {
      revert();
      return;
    }
    editable.textContent = newVal;
    void h.renameFile(rp, newVal + fileExt(rp)).then((newPath) => {
      if (!newPath) {
        revert();
        return;
      }
      retargetRow(editable, rp, newPath);
      editable.textContent = filenameFromPath(newPath);
    });
    return;
  }
  editable.textContent = newVal;
  void saveTags(rp, { [field as TagField]: newVal }).then((stored) => {
    if (!stored) {
      revert();
      h.toast("Fehler beim Speichern");
      return;
    }
    show(editable, String(stored[field] ?? newVal), rp);
    h.onTagsSaved?.(rp);
    h.toast("Gespeichert");
  });
}
