/**
 * Single save path for track metadata (edit modal, inline cells, BPM menu).
 * Writes via API, then patches every list copy-on-write with server values.
 */

import { getState } from "./stateBridge";
import { apiUrl, type Endpoint } from "./apiPaths";
import { replaceItemFields } from "./catalogQuery";

export type TagField = "title" | "artist" | "album" | "genre" | "year";
export const TAG_FIELDS: TagField[] = ["title", "artist", "album", "genre", "year"];

/** User-facing error for an invalid value, else "". Mirrors server checks. */
export function fieldError(field: string, value: string): string {
  if ((field === "title" || field === "name") && !value) return "Feld darf nicht leer sein";
  if (field === "year" && value && !/^\d{4}(-\d{2}){0,2}$/.test(value)) return "Jahr: JJJJ oder JJJJ-MM-TT";
  return "";
}

export function patchTrack(relativePath: string, fields: Partial<CatalogItem>): void {
  const s = getState();
  if (s) replaceItemFields([s.allItems, s.playlistItems, s.filteredItems, s.userQueue], relativePath, fields);
}

export function isCurrentTrack(relativePath: string): boolean {
  const s = getState();
  return !!s && s.currentIndex >= 0 && s.filteredItems[s.currentIndex]?.relative_path === relativePath;
}

export function postJson<T>(endpoint: Endpoint, body: unknown): Promise<T | null> {
  return fetch(apiUrl(endpoint), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
}

/** Write tags; resolves stored values, or null on failure. Never rejects. */
export async function saveTags(
  relativePath: string,
  fields: Partial<Record<TagField, string>>
): Promise<Partial<CatalogItem> | null> {
  const d = await postJson<{ ok?: boolean; item?: Partial<CatalogItem> }>("metadataEdit", { path: relativePath, ...fields });
  if (!d || !d.ok) return null;
  const stored = { ...fields, ...(d.item || {}) } as Partial<CatalogItem>;
  patchTrack(relativePath, stored);
  return stored;
}

/** Write a manual BPM value; resolves the stored value, or null on failure. */
export async function saveBpm(relativePath: string, bpm: number): Promise<number | null> {
  const d = await postJson<{ ok?: boolean; bpm?: number }>("bpmSet", { path: relativePath, bpm });
  if (!d || !d.ok) return null;
  const stored = d.bpm ?? bpm;
  patchTrack(relativePath, { bpm: stored });
  return stored;
}
