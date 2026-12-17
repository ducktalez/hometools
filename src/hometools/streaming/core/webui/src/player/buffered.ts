/**
 * Buffered ranges (`media.buffered`) as seekbar fractions (pure).
 * Played part (left of playhead) and ahead part split separately so bars
 * can show: buffered+played = accent, buffered+ahead = faint accent, gap = base.
 */

/** [start, end] as fraction 0..1. */
export type Span = [number, number];

/** Spans below this width (fraction) dropped/merged — avoids hairline gaps. */
const EPS = 0.002;

interface RangesLike {
  length: number;
  start(i: number): number;
  end(i: number): number;
}

/** TimeRanges -> sorted, merged, clamped fractions. Bad input -> []. */
export function bufferedSpans(ranges: RangesLike | null | undefined, dur: number): Span[] {
  if (!ranges || !dur || !isFinite(dur) || dur <= 0) return [];
  const out: Span[] = [];
  try {
    for (let i = 0; i < ranges.length; i++) {
      const s = Math.max(0, Math.min(1, ranges.start(i) / dur));
      const e = Math.max(0, Math.min(1, ranges.end(i) / dur));
      if (isFinite(s) && isFinite(e) && e > s) out.push([s, e]);
    }
  } catch {
    return [];
  }
  out.sort((a, b) => a[0] - b[0]);
  const merged: Span[] = [];
  for (const sp of out) {
    const last = merged[merged.length - 1];
    if (last && sp[0] <= last[1] + EPS) last[1] = Math.max(last[1], sp[1]);
    else merged.push([sp[0], sp[1]]);
  }
  return merged;
}

/** Split spans at playhead *prog* (0..1). */
export function splitSpans(spans: Span[], prog: number): { played: Span[]; ahead: Span[] } {
  const p = Math.max(0, Math.min(1, prog || 0));
  const played: Span[] = [];
  const ahead: Span[] = [];
  for (const [s, e] of spans) {
    if (e <= p) played.push([s, e]);
    else if (s >= p) ahead.push([s, e]);
    else {
      played.push([s, p]);
      ahead.push([p, e]);
    }
  }
  return { played, ahead };
}

/** Fraction x inside any span. */
export function inSpans(spans: Span[], x: number): boolean {
  for (const [s, e] of spans) if (x >= s && x <= e) return true;
  return false;
}
