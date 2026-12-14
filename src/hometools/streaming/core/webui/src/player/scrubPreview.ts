/**
 * Core scrub preview: sprite frame + time above seekbar hover position.
 * Source injected (`setSource({meta, url})`) -> audio/video/organizer each
 * use own endpoints. No sprite -> time label only.
 */
import { fmtTime } from "./time";

export interface SpriteMeta {
  cols: number;
  rows?: number;
  frame_w: number;
  frame_h: number;
  count: number;
  interval: number;
}

export interface SpriteSource {
  meta: SpriteMeta;
  url: string;
}

/** Source rect of frame for `seekTime` inside sprite sheet; idx clamped to count-1. */
export function spriteFrameRect(meta: SpriteMeta, seekTime: number): { sx: number; sy: number; sw: number; sh: number } {
  const idx = Math.max(0, Math.min(Math.floor(seekTime / meta.interval), meta.count - 1));
  const col = idx % meta.cols;
  const row = Math.floor(idx / meta.cols);
  return { sx: col * meta.frame_w, sy: row * meta.frame_h, sw: meta.frame_w, sh: meta.frame_h };
}

/** Box left (px) centered on *x*, kept inside track [0, trackW]. */
export function scrubLeft(x: number, boxW: number, trackW: number): number {
  if (boxW >= trackW) return 0;
  return Math.max(0, Math.min(trackW - boxW, x - boxW / 2));
}

/** Valid sprite meta (server JSON) or null. */
export function asSpriteMeta(v: unknown): SpriteMeta | null {
  const m = v as Partial<SpriteMeta> | null;
  if (!m || typeof m !== "object") return null;
  const ok = [m.cols, m.frame_w, m.frame_h, m.count, m.interval].every((n) => typeof n === "number" && n > 0);
  return ok ? (m as SpriteMeta) : null;
}

export interface ScrubPreview {
  setSource(src: SpriteSource | null): void;
  hasSprite(): boolean;
  show(t: number, x: number, trackW: number, label?: string): void;
  hide(): void;
  destroy(): void;
}

export function scrubHtml(): string {
  return '<div class="ht-pl-scrub" hidden><canvas class="ht-pl-scrub-img"></canvas><span class="ht-pl-scrub-t"></span></div>';
}

/** *host* = positioned track element (scrub box absolutely inside). */
export function createScrubPreview(host: HTMLElement): ScrubPreview {
  let box = host.querySelector<HTMLElement>(".ht-pl-scrub");
  if (!box) {
    host.insertAdjacentHTML("beforeend", scrubHtml());
    box = host.querySelector<HTMLElement>(".ht-pl-scrub") as HTMLElement;
  }
  const el = box;
  const canvas = el.querySelector<HTMLCanvasElement>("canvas") as HTMLCanvasElement;
  const label = el.querySelector<HTMLElement>(".ht-pl-scrub-t") as HTMLElement;
  let meta: SpriteMeta | null = null;
  let img: HTMLImageElement | null = null;
  let seq = 0;

  function setSource(src: SpriteSource | null): void {
    const my = ++seq;
    meta = null;
    img = null;
    el.classList.remove("has-img");
    if (!src) return;
    const m = asSpriteMeta(src.meta);
    if (!m) return;
    const im = new (host.ownerDocument.defaultView || window).Image();
    im.onload = () => {
      if (my !== seq) return; // newer source meanwhile
      meta = m;
      img = im;
      canvas.width = m.frame_w;
      canvas.height = m.frame_h;
    };
    im.src = src.url;
  }

  function show(t: number, x: number, trackW: number, text?: string): void {
    el.hidden = false;
    label.textContent = text !== undefined ? text : fmtTime(t);
    const withImg = !!(meta && img);
    el.classList.toggle("has-img", withImg);
    if (meta && img) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const r = spriteFrameRect(meta, t);
        ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, meta.frame_w, meta.frame_h);
      }
    }
    el.style.left = scrubLeft(x, el.offsetWidth, trackW) + "px";
  }

  return {
    setSource,
    hasSprite: () => !!(meta && img),
    show,
    hide() {
      el.hidden = true;
    },
    destroy() {
      seq++;
      el.remove();
    },
  };
}
