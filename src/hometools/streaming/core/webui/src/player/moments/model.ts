/**
 * Moments model (pure): span math, pin drag, active/merge lookup, bubble
 * packing, mark parsing, intro auto-skip rule. Structural `MomentLike` ->
 * organizer now, audio/video later via `MomentActions` adapter.
 */
import { clamp, esc, fmtTime } from "../time";

export interface MomentLike {
  id: number;
  t: number;
  /** Span length (s); 0 = point. */
  length?: number;
  marks?: string[];
  note?: string;
  is_thumb?: boolean;
  is_intro?: boolean;
  /** Explicit per-mark scene ratings (pct 0..100; missing = default). */
  mark_ratings?: Record<string, number>;
}

export interface Span {
  t: number;
  length: number;
}

export interface MomentPatchLike {
  t?: number;
  length?: number;
  marks?: string[];
  note?: string;
  is_thumb?: boolean;
  is_intro?: boolean;
}

/** Backend adapter (organizer now, audio/video later): lane + editor call these. */
export interface MomentActions {
  patch(id: number, patch: MomentPatchLike): Promise<void> | void;
  remove(id: number): Promise<void> | void;
  seek(t: number): void;
  /** Rate mark *name* on moment (stars of 5; null = reset, 0 = wrong here). Optional: editor shows stars only if set. */
  rateMark?(id: number, name: string, stars: number | null): Promise<void> | void;
}

/** Mark rating default (pct) = 3/5 stars; mirror of core tags RATING_DEFAULT. */
export const MARK_RATING_DEFAULT = 60;

export const MERGE_WINDOW = 2;
export const ACTIVE_WINDOW = 3;
export const THUMB_LABEL = "Thumbnail";
export const INTRO_LABEL = "Intro";
/** Intro end tolerance: no skip when this close to end anyway. */
export const INTRO_TAIL = 0.5;
/** Max timeupdate step counted as "playback ran into intro" (larger = seek). */
export const INTRO_RUN_STEP = 2;

export function spanLen(m: MomentLike): number {
  return m.length && m.length > 0 ? m.length : 0;
}

export function momentEnd(m: MomentLike): number {
  return m.t + spanLen(m);
}

/** Special + free marks as display names. */
export function momentMarks(m: MomentLike): string[] {
  const out: string[] = [];
  if (m.is_intro) out.push(INTRO_LABEL);
  if (m.is_thumb) out.push(THUMB_LABEL);
  return out.concat(m.marks || []);
}

/** "1:15" or "1:15-1:30" (span). */
export function momentRange(m: MomentLike): string {
  return spanLen(m) ? fmtTime(m.t) + "-" + fmtTime(momentEnd(m)) : fmtTime(m.t);
}

/** Editor span label: "Länge 0:15" / "Punkt". */
export function lengthLabel(m: MomentLike): string {
  const len = spanLen(m);
  return len ? "Länge " + (fmtTime(len) || "0:00") : "Punkt";
}

/** "1:15 Explosion, Schuss - note" (tooltips). */
export function momentTitle(m: MomentLike): string {
  const marks = momentMarks(m);
  return momentRange(m) + (marks.length ? " " + marks.join(", ") : "") + (m.note ? " - " + m.note : "");
}

/** Marker position in percent (0..100), null if duration unknown. */
export function markerPct(t: number, duration: number | null): number | null {
  if (!duration || duration <= 0) return null;
  return clamp((t / duration) * 100, 0, 100);
}

/** Marker bar in percent: left + width (0 = point). Null without duration. */
export function markerSpan(m: MomentLike, duration: number | null): { left: number; width: number } | null {
  const left = markerPct(m.t, duration);
  if (left === null || !duration) return null;
  const width = clamp((spanLen(m) / duration) * 100, 0, 100 - left);
  return { left, width };
}

/** Inline style for a marker bar. */
export function markerStyle(m: MomentLike, duration: number | null): string | null {
  const s = markerSpan(m, duration);
  if (!s) return null;
  return "left:" + s.left.toFixed(2) + "%" + (s.width > 0 ? ";width:" + s.width.toFixed(2) + "%" : "");
}

/**
 * Pin drag -> new span. Left (start): span -> start moves, end fixed;
 * point -> whole point moves. Right (end): length.
 * Clamp t >= 0, length >= 0, end <= duration (if known).
 */
export function dragPin(side: "left" | "right", m: MomentLike, t: number, duration: number | null): Span {
  const max = duration && duration > 0 ? duration : Infinity;
  const end = Math.min(momentEnd(m), max);
  if (side === "left" && spanLen(m) <= 0) return { t: clamp(t, 0, max), length: 0 };
  if (side === "left") {
    const start = clamp(t, 0, end);
    return { t: start, length: end - start };
  }
  const start = clamp(m.t, 0, max);
  return { t: start, length: clamp(t, start, max) - start };
}

/** Nearest moment within *win* s of *t* (client mirror of server merge), else null. */
export function mergeTarget<M extends MomentLike>(moments: M[], t: number, win = MERGE_WINDOW): M | null {
  let best: M | null = null;
  for (const m of moments) {
    const d = Math.abs(m.t - t);
    if (d <= win && (!best || d < Math.abs(best.t - t))) best = m;
  }
  return best;
}

/** Moment playing "now": latest start with t <= time < t + max(length, win). */
export function activeMoment(moments: MomentLike[], time: number, win = ACTIVE_WINDOW): number | null {
  let hit: MomentLike | null = null;
  for (const m of moments) {
    if (m.t <= time && time - m.t <= Math.max(spanLen(m), win) && (!hit || m.t >= hit.t)) hit = m;
  }
  return hit ? hit.id : null;
}

/**
 * Moment under pointer time *t* (hover only, never blocks seeking):
 * nearest point/edge within *tol* s wins, else shortest span containing t.
 */
export function hitMoment(moments: MomentLike[], t: number, tol: number): number | null {
  let near: MomentLike | null = null;
  let nearD = Infinity;
  let span: MomentLike | null = null;
  for (const m of moments) {
    const len = spanLen(m);
    const d = Math.min(Math.abs(t - m.t), len > 0 ? Math.abs(t - m.t - len) : Infinity);
    if (d <= tol && d < nearD) {
      near = m;
      nearD = d;
    }
    if (len > 0 && t >= m.t && t <= m.t + len && (!span || len < spanLen(span))) span = m;
  }
  const hit = near || span;
  return hit ? hit.id : null;
}

export function introOf<M extends MomentLike>(moments: M[]): M | null {
  return moments.find((m) => m.is_intro && spanLen(m) > 0) || null;
}

/**
 * Auto-skip target (intro end) or null.
 * Skip only when playback runs into intro: prev < start (small step), or
 * fresh start (prev null) near intro start. Never after user seek into it.
 */
export function introSkipTarget(prev: number | null, cur: number, intro: Span | null, userSeek: boolean): number | null {
  if (!intro || !(intro.length > 0) || userSeek) return null;
  const end = intro.t + intro.length;
  if (cur < intro.t || cur >= end - INTRO_TAIL) return null;
  if (prev === null) return cur <= intro.t + 1 ? end : null;
  return prev < intro.t && cur - prev <= INTRO_RUN_STEP ? end : null;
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

/** Moment has mark *name* (case-insensitive). */
export function hasMark(m: MomentLike, name: string): boolean {
  const key = name.toLowerCase();
  return (m.marks || []).some((x) => x.toLowerCase() === key);
}

/** Explicit rating (pct) of mark *name* on *m* (case-insensitive), null = unrated. */
export function markRating(m: MomentLike, name: string): number | null {
  const key = name.toLowerCase();
  for (const [k, v] of Object.entries(m.mark_ratings || {})) if (k.toLowerCase() === key) return v;
  return null;
}

/** Effective mark rating (pct): explicit or default. */
export function markScore(m: MomentLike, name: string): number {
  const r = markRating(m, name);
  return r === null ? MARK_RATING_DEFAULT : r;
}

/** Distinct free marks over moments (first spelling), most frequent first, then name. */
export function markNames(moments: MomentLike[]): string[] {
  const by = new Map<string, { name: string; n: number }>();
  for (const m of moments)
    for (const name of m.marks || []) {
      const e = by.get(name.toLowerCase());
      if (e) e.n++;
      else by.set(name.toLowerCase(), { name, n: 1 });
    }
  return Array.from(by.values())
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
    .map((e) => e.name);
}

/** Scenes with mark *name* ranked by that mark's rating (desc), then time. Rated 0 (wrong) dropped. */
export function rankByMark<M extends MomentLike>(moments: M[], name: string): M[] {
  return moments
    .filter((m) => hasMark(m, name) && markScore(m, name) > 0)
    .sort((a, b) => markScore(b, name) - markScore(a, name) || a.t - b.t);
}

/** Marker class list (prefix per consumer: `ht-mom-mark`, `org-mark`). */
export function markClass(m: MomentLike, base = "ht-mom-mark"): string {
  return base + (m.is_thumb ? " thumb" : "") + (m.is_intro ? " intro" : "") + (spanLen(m) ? " span" : "");
}

/** Static marker bars (cards; non-interactive). */
export function markersHtml(moments: MomentLike[], duration: number | null, base = "ht-mom-mark"): string {
  return moments
    .map((m) => {
      const style = markerStyle(m, duration);
      if (style === null) return "";
      return '<span class="' + markClass(m, base) + '" style="' + style + '" title="' + esc(momentTitle(m)) + '"></span>';
    })
    .join("");
}
