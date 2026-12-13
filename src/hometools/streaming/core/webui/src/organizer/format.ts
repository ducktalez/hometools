/** Pure helpers for organizer rendering (no DOM access). */
import type { FolderEntry, Moment, OrgItem, Root } from "./api";

export type Icons = Record<string, string>;

export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/** 75 -> "1:15", 3725 -> "1:02:05". */
export function fmtTime(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !isFinite(sec) || sec < 0) return "";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => (n < 10 ? "0" : "") + n;
  return h ? h + ":" + pad(m) + ":" + pad(r) : m + ":" + pad(r);
}

/** Marker position in percent (0..100), null if duration unknown. */
export function markerPct(t: number, duration: number | null): number | null {
  if (!duration || duration <= 0) return null;
  return Math.max(0, Math.min(100, (t / duration) * 100));
}

export function starsHtml(rating: number, icons: Icons, cls = "org-stars"): string {
  let out = '<span class="' + cls + '" data-rating="' + rating + '">';
  for (let n = 1; n <= 5; n++) {
    out +=
      '<button type="button" class="org-star' +
      (n <= rating ? " on" : "") +
      '" data-star="' +
      n +
      '" aria-label="' +
      n +
      ' Sterne">' +
      '<span class="ic-on">' +
      icons.star +
      '</span><span class="ic-off">' +
      icons.starEmpty +
      "</span></button>";
  }
  return out + "</span>";
}

export function markersHtml(moments: Moment[], duration: number | null): string {
  return moments
    .map((m) => {
      const pct = markerPct(m.t, duration);
      if (pct === null) return "";
      return (
        '<span class="org-mark' +
        (m.is_best ? " best" : "") +
        '" style="left:' +
        pct.toFixed(2) +
        '%" title="' +
        esc(fmtTime(m.t) + (m.label ? " " + m.label : "")) +
        '"></span>'
      );
    })
    .join("");
}

export function cardHtml(item: OrgItem, icons: Icons): string {
  const thumb = item.thumb_rev
    ? '<img loading="lazy" decoding="async" alt="" src="/organizer/thumb/' + item.id + "?v=" + item.thumb_rev + '">'
    : '<span class="org-ph">' + icons.image + "</span>";
  const dur = fmtTime(item.duration);
  return (
    '<article class="org-card" data-id="' +
    item.id +
    '">' +
    '<div class="org-thumb" data-org-preview="' +
    item.id +
    '">' +
    thumb +
    (dur ? '<span class="org-dur">' + dur + "</span>" : "") +
    (item.moments.length ? '<span class="org-marks">' + markersHtml(item.moments, item.duration) + "</span>" : "") +
    "</div>" +
    '<div class="org-meta">' +
    '<div class="org-title" title="' +
    esc(item.rel_path) +
    '">' +
    esc(item.title) +
    "</div>" +
    '<div class="org-sub"><span class="org-folder">' +
    esc(item.folder || "/") +
    "</span>" +
    starsHtml(item.rating, icons) +
    "</div></div></article>"
  );
}

export interface FolderOption {
  value: string;
  label: string;
  depth: number;
}

function basename(path: string): string {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/** Select options: per root "<id>:" then nested "<id>:<folder>". */
export function folderOptions(roots: Root[], folders: FolderEntry[]): FolderOption[] {
  const out: FolderOption[] = [];
  for (const root of roots) {
    out.push({ value: root.id + ":", label: basename(root.path) + " (" + root.count + ")", depth: 0 });
    for (const f of folders) {
      if (f.root_id !== root.id) continue;
      const depth = f.folder.split("/").length;
      out.push({ value: root.id + ":" + f.folder, label: basename(f.folder) + " (" + f.count + ")", depth });
    }
  }
  return out;
}

/** "3:a/b" -> {root: 3, folder: "a/b"}; "" -> nulls. */
export function parseFolderValue(value: string): { root: number | null; folder: string } {
  const idx = value.indexOf(":");
  if (idx < 0) return { root: null, folder: "" };
  const root = parseInt(value.slice(0, idx), 10);
  return { root: isFinite(root) ? root : null, folder: value.slice(idx + 1) };
}

/** Neighbour index for prev/next, wrapping. -1 when list empty. */
export function neighbour(ids: number[], current: number, delta: number): number {
  if (!ids.length) return -1;
  const i = ids.indexOf(current);
  if (i < 0) return ids[0];
  return ids[(i + delta + ids.length) % ids.length];
}
