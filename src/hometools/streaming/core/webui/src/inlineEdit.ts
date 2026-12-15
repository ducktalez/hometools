/**
 * Table inline edit (tools mode). Cells are not editable by default;
 * `beginInlineEdit` (Explorer-style slow second click) turns one cell
 * editable, `saveInlineTableEdit` (blur/Enter) writes + locks it again.
 * Field `name` = filename stem: rename via `renameFile` (extension kept).
 * Other fields (`artist`, `title`) = tag write via metadata edit endpoint.
 * Reverts cell on error or Escape-cancel. State via `htState`.
 */

import { getState } from "./stateBridge";
import { filenameFromPath } from "./pathUtils";
import { apiUrl } from "./apiPaths";

export interface InlineEditHooks {
  toast(msg: string): void;
  /** Rename file in place; resolves new relative path or null. */
  renameFile?(relativePath: string, newName: string): Promise<string | null>;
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

/** Text shown in the locked cell (mirrors `trackRowHtml`). */
function displayValue(field: string, t: Rec | undefined, rp: string): string {
  if (field === "artist") return (t && String(t.artist || "")) || rp;
  return editValue(field, t, rp);
}

function lock(cell: HTMLElement): void {
  if (typeof cell.removeAttribute === "function") cell.removeAttribute("contenteditable");
}

/** Make `cell` editable, fill with raw value, focus + select all. */
export function beginInlineEdit(cell: HTMLElement): void {
  const field = cell.dataset.field;
  const rp = cell.dataset.relativePath;
  if (!field || !rp || cell.isContentEditable) return;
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
  const revert = () => {
    editable.textContent = displayValue(field, t, rp);
  };
  if (cancelled || newVal === oldVal) {
    revert();
    return;
  }
  if (!newVal) {
    revert();
    h.toast("Feld darf nicht leer sein");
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
  const payload: Record<string, string> = { path: rp };
  payload[field] = newVal;
  fetch(apiUrl("metadataEdit"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d || !d.ok) {
        revert();
        h.toast("Fehler beim Speichern");
        return;
      }
      if (t) t[field] = newVal;
      editable.textContent = newVal;
      h.toast("Gespeichert");
    })
    .catch(() => {
      revert();
      h.toast("Fehler beim Speichern");
    });
}
