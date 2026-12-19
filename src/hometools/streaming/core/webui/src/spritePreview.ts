/**
 * Seekbar hover preview for audio/video player bar = core
 * `player/scrubPreview` on `#progress-track`. Video: sprite frames
 * (`<api>/sprites` meta + `/thumb?size=sprite` sheet), reloaded per item via
 * `loadSpriteData(relPath)` (playItem hook). Audio / no sprite: time only.
 */
import { apiUrl } from "./apiPaths";
import { createScrubPreview, spriteFrameRect, type ScrubPreview, type SpriteMeta } from "./player/scrubPreview";

export { spriteFrameRect, type SpriteMeta };

export interface SpritePreviewEls {
  isVideoMode: boolean;
  /** Seekbar host; scrub box is appended inside. */
  track: HTMLElement | null;
}

let _scrub: ScrubPreview | null = null;
let _video = false;
let _seq = 0;

export function loadSpriteData(relativePath: string): void {
  const my = ++_seq;
  const s = _scrub;
  if (!s) return;
  s.setSource(null);
  if (!_video || !relativePath) return;
  const q = encodeURIComponent(relativePath);
  try {
    fetch(apiUrl("sprites") + "?path=" + q)
      .then((r) => (r.ok ? r.json() : null))
      .then((meta: SpriteMeta | null) => {
        if (my !== _seq || !meta) return;
        s.setSource({ meta, url: "/thumb?path=" + q + "&size=sprite" });
      })
      .catch(() => {});
  } catch {
    /* ignore */
  }
}

/** Hover at *t* seconds, *x* px inside a *width* px track. */
export function showScrub(t: number, x: number, width: number): void {
  if (_scrub) _scrub.show(t, x, width);
}

export function hideScrub(): void {
  if (_scrub) _scrub.hide();
}

export function destroySpritePreview(): void {
  _seq++;
  if (_scrub) _scrub.destroy();
  _scrub = null;
}

export function initSpritePreview(els: SpritePreviewEls): void {
  destroySpritePreview();
  _video = els.isVideoMode;
  if (els.track) _scrub = createScrubPreview(els.track);
}
