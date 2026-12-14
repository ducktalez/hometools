/** Player time/HTML helpers (pure, shared by all core player blocks). */

/** 75 -> "1:15", 3725 -> "1:02:05"; invalid -> "". */
export function fmtTime(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !isFinite(sec) || sec < 0) return "";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => (n < 10 ? "0" : "") + n;
  return h ? h + ":" + pad(m) + ":" + pad(r) : m + ":" + pad(r);
}

export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/** Pointer x -> fraction 0..1 of track. */
export function seekFraction(clientX: number, left: number, width: number): number {
  if (!width) return 0;
  return Math.max(0, Math.min(1, (clientX - left) / width));
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export type Icons = Record<string, string>;
