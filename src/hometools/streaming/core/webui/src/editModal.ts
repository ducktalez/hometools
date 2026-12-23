/**
 * Metadata edit modal: tags, BPM, rating, filename. Works from every view
 * (kebab, player bar). Only changed fields are written (`metadataSave.ts`).
 */

import { getState } from "./stateBridge";
import { apiUrl } from "./apiPaths";
import { editModalRatingStars, toggleEditRating } from "./playerControls";
import { fieldError, isCurrentTrack, patchTrack, saveBpm, saveTags, TAG_FIELDS, type TagField } from "./metadataSave";
import { editValue, fileExt } from "./inlineEdit";

export interface EditModalHooks {
  metadataEditEnabled: boolean;
  ratingWriteEnabled: boolean;
  icStarFilled: string;
  icStarEmpty: string;
  toast(msg: string): void;
  applyFilter(): void;
  renderPlayerRating(stars: number): void;
  rebuildShuffleQueue(idx: number): void;
  setPlayerText(title: string, artist: string): void;
  saveCatalogCache(): void;
  renameFile(relativePath: string, newName: string): Promise<string | null>;
}

let _editModalRating = 0;
let _item: CatalogItem | null = null;

function input(id: string): HTMLInputElement | null {
  return document.getElementById(id) as HTMLInputElement | null;
}

export function renderEditModalRating(stars: number, h: EditModalHooks): void {
  const container = document.getElementById("edit-modal-rating");
  if (!container) return;
  const view = editModalRatingStars(stars);
  _editModalRating = view.rounded;
  container.innerHTML = "";
  view.stars.forEach((sv) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "edit-modal-rating-star" + (sv.active ? " active" : "");
    btn.innerHTML = sv.active ? h.icStarFilled : h.icStarEmpty;
    btn.dataset.star = String(sv.star);
    btn.title = sv.title;
    container.appendChild(btn);
  });
}

/** Wire hover/click on the modal's star row. Call once at startup. */
export function initEditModalRatingEvents(h: EditModalHooks): void {
  const container = document.getElementById("edit-modal-rating");
  if (!container) return;
  container.addEventListener("mouseover", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>(".edit-modal-rating-star");
    if (!btn) return;
    const n = parseInt(btn.dataset.star || "0", 10);
    container.querySelectorAll(".edit-modal-rating-star").forEach((b, i) => b.classList.toggle("hover", i < n));
  });
  container.addEventListener("mouseleave", () => {
    container.querySelectorAll(".edit-modal-rating-star").forEach((b) => b.classList.remove("hover"));
  });
  container.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>(".edit-modal-rating-star");
    if (!btn) return;
    const n = parseInt(btn.dataset.star || "0", 10);
    renderEditModalRating(toggleEditRating(n, _editModalRating), h);
  });
}

const FORM_FIELDS = [...TAG_FIELDS, "bpm", "name"] as const;
type FormField = (typeof FORM_FIELDS)[number];

function initialValue(field: FormField, t: CatalogItem): string {
  if (field === "bpm") return t.bpm ? String(Math.round(t.bpm)) : "";
  return editValue(field, t, t.relative_path);
}

const fieldInput = (field: FormField): HTMLInputElement | null => input("edit-modal-" + field + "-input");

export function openEditModal(t: CatalogItem | null | undefined, h: EditModalHooks): void {
  const backdrop = document.getElementById("edit-modal-backdrop");
  if (!t || !backdrop || !h.metadataEditEnabled) return;
  _item = t;
  FORM_FIELDS.forEach((f) => {
    const el = fieldInput(f);
    if (el) el.value = initialValue(f, t);
  });
  const ratingField = document.getElementById("edit-modal-rating-field");
  if (ratingField) ratingField.style.display = h.ratingWriteEnabled ? "" : "none";
  if (h.ratingWriteEnabled) renderEditModalRating(t.rating || 0, h);
  backdrop.removeAttribute("hidden");
  document.body.classList.add("modal-open");
  fieldInput("title")?.focus();
}

export function closeEditModal(): void {
  const backdrop = document.getElementById("edit-modal-backdrop");
  if (backdrop) backdrop.setAttribute("hidden", "");
  document.body.classList.remove("modal-open");
}

/** Trimmed form values that differ from the item. */
function changedFields(t: CatalogItem): Partial<Record<FormField, string>> {
  const out: Partial<Record<FormField, string>> = {};
  FORM_FIELDS.forEach((f) => {
    const el = fieldInput(f);
    if (!el) return;
    const v = el.value.trim();
    if (v !== initialValue(f, t)) out[f] = v;
  });
  return out;
}

export async function submitEditModal(h: EditModalHooks): Promise<void> {
  const s = getState();
  const t = _item;
  if (!s || !t) return;
  const path = t.relative_path;
  const { bpm, name, ...tags } = changedFields(t);
  const invalid = Object.entries({ ...tags, ...(name === undefined ? {} : { name }) })
    .map(([f, v]) => fieldError(f, v as string))
    .find(Boolean);
  const bpmValue = Number((bpm || "").replace(",", "."));
  if (invalid || (bpm !== undefined && !(bpmValue > 0))) {
    h.toast(invalid || "Bitte einen g\u00fcltigen BPM-Wert eingeben");
    return;
  }
  const saveBtn = document.getElementById("edit-modal-save-btn") as HTMLButtonElement | null;
  if (saveBtn) saveBtn.disabled = true;

  const newRating = _editModalRating;
  const ratingChanged = h.ratingWriteEnabled && newRating !== Math.round(t.rating || 0);
  const saveRating = (): Promise<boolean> =>
    fetch(apiUrl("rating"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, rating: newRating }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { ok?: boolean; rating?: number } | null) => {
        if (!d || !d.ok) return false;
        patchTrack(path, { rating: d.rating ?? newRating });
        return true;
      })
      .catch(() => false);

  // Sequential: all of these rewrite the same file.
  let ok = true;
  if (Object.keys(tags).length) ok = !!(await saveTags(path, tags as Partial<Record<TagField, string>>));
  if (ok && bpm !== undefined) ok = (await saveBpm(path, bpmValue)) !== null;
  if (ok && ratingChanged) ok = await saveRating();
  let finalPath = path;
  let renamed = true;
  if (ok && name !== undefined) {
    const p = await h.renameFile(path, name + fileExt(path)); // toasts by itself
    renamed = !!p;
    finalPath = p || path;
  }

  if (saveBtn) saveBtn.disabled = false;
  // Partial success possible: keep dialog open, but show what was stored.
  const stored = s.allItems.find((x) => x.relative_path === finalPath) || t;
  _item = stored;
  if (ok && renamed) closeEditModal();
  h.saveCatalogCache();
  h.applyFilter();
  if (isCurrentTrack(finalPath)) {
    h.setPlayerText(stored.title || "", stored.artist || "");
    if (ratingChanged) h.renderPlayerRating(stored.rating || 0);
  }
  if (ratingChanged && s.shuffleMode === "weighted") h.rebuildShuffleQueue(s.currentIndex);
  if (!ok) h.toast("Fehler beim Speichern");
  else if (renamed && name === undefined) h.toast("Gespeichert");
}
