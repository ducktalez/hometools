/** Pure helpers for organizer rendering (no DOM access). */
import type { FolderEntry, Moment, OrgItem, Root } from "./api";
import { cardTagsHtml } from "../tags";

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

export const MERGE_WINDOW = 2;
export const ACTIVE_WINDOW = 3;
export const THUMB_LABEL = "Thumbnail";

/** Special + free marks as display names. */
export function momentMarks(m: Moment): string[] {
  const out: string[] = [];
  if (m.is_thumb) out.push(THUMB_LABEL);
  return out.concat(m.marks || []);
}

/** "1:15 Explosion, Schuss - note" (tooltips). */
export function momentTitle(m: Moment): string {
  const marks = momentMarks(m);
  return fmtTime(m.t) + (marks.length ? " " + marks.join(", ") : "") + (m.note ? " - " + m.note : "");
}

export function markClass(m: Moment): string {
  return "org-mark" + (m.is_thumb ? " thumb" : "");
}

/** "Explosion, schuss ,explosion" -> ["Explosion", "schuss"] (trim, collapse, dedupe case-insensitive). */
export function parseMarks(input: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.split(/[,;\n]/)) {
    const name = raw.split(/\s+/).filter(Boolean).join(" ").slice(0, 60);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** Merge marks lists keeping first spelling. */
export function mergeMarks(a: string[], b: string[]): string[] {
  return parseMarks(a.concat(b).join(","));
}

/** Nearest moment within *win* s of *t* (client mirror of server merge), else null. */
export function mergeTarget(moments: Moment[], t: number, win = MERGE_WINDOW): Moment | null {
  let best: Moment | null = null;
  for (const m of moments) {
    const d = Math.abs(m.t - t);
    if (d <= win && (!best || d < Math.abs(best.t - t))) best = m;
  }
  return best;
}

/** Moment playing "now": latest with t <= time and time - t <= win. */
export function activeMoment(moments: Moment[], time: number, win = ACTIVE_WINDOW): number | null {
  let hit: Moment | null = null;
  for (const m of moments) if (m.t <= time && time - m.t <= win && (!hit || m.t >= hit.t)) hit = m;
  return hit ? hit.id : null;
}

export interface BubbleBox {
  /** Anchor x (px, mark position). */
  x: number;
  /** Bubble width (px). */
  w: number;
}

export interface BubbleSlot {
  /** Row from timeline upwards; -1 = no room (hidden). */
  row: number;
  /** Left edge (px), clamped into track. */
  left: number;
}

/** Greedy row packing: bubble starts at its mark, shifted left at track end; overlap -> next row. */
export function layoutBubbles(boxes: BubbleBox[], trackW: number, maxRows = 3, gap = 4): BubbleSlot[] {
  const ends: number[] = [];
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a].x - boxes[b].x);
  const out: BubbleSlot[] = boxes.map(() => ({ row: -1, left: 0 }));
  for (const i of order) {
    const b = boxes[i];
    const left = Math.max(0, Math.min(b.x, trackW - b.w));
    let row = -1;
    for (let r = 0; r < maxRows; r++) {
      if (ends[r] === undefined || left >= ends[r] + gap) {
        row = r;
        break;
      }
    }
    if (row >= 0) ends[row] = left + b.w;
    out[i] = { row, left };
  }
  return out;
}

export function markersHtml(moments: Moment[], duration: number | null): string {
  return moments
    .map((m) => {
      const pct = markerPct(m.t, duration);
      if (pct === null) return "";
      return '<span class="' + markClass(m) + '" style="left:' + pct.toFixed(2) + '%" title="' + esc(momentTitle(m)) + '"></span>';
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
    cardTagsHtml(item.tags) +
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
