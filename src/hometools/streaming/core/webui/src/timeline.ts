/**
 * Player timeline: core seekbar (`player/seekbar`) on `#progress-track`,
 * timeupdate/loadedmetadata UI, background-audio UI sync, progress flush on
 * hide/unload. Duration = bg audio (hidden) > player > catalog fallback.
 */

import { getBgAudio } from "./bgAudio";
import { drawWaveform } from "./waveform";
import { isCrossfading } from "./crossfade";
import { cancelProgressTimer } from "./progress";
import { getState } from "./stateBridge";
import { createSeekbar, type Seekbar } from "./player/seekbar";
import { bufferedSpans } from "./player/buffered";

/** Seconds per arrow key on the focused seekbar. */
export const KEY_SEEK_STEP = 5;

export interface TimelineHooks {
  player: HTMLMediaElement;
  timeCur: HTMLElement;
  timeDur: HTMLElement;
  /** Seekbar host (`.ht-pl-seek` markup); null = no seek UI. */
  track: HTMLElement | null;
  isVideoPlayer: boolean;
  crossfadeDuration: number;
  fmtTime(s: number): string;
  getItemDuration(): number;
  setItemDuration(d: number): void;
  saveProgressNow(): void;
  saveProgressDebounced(): void;
  updateSkipIntroBtn(): void;
  startCrossfade(): void;
  /** Pointer hover over track (scrub preview). */
  onHover?(t: number, x: number, width: number): void;
  onLeave?(): void;
}

let _seekbar: Seekbar | null = null;

/** Duration used for seeking: bg audio when hidden, else player, else catalog. */
export function effectiveDuration(h: Pick<TimelineHooks, "player" | "getItemDuration">): number {
  const bg = getBgAudio();
  if (bg && !bg.muted && document.hidden && isFinite(bg.duration)) return bg.duration;
  if (isFinite(h.player.duration)) return h.player.duration;
  return h.getItemDuration() || 0;
}

function renderPos(h: TimelineHooks, cur: number, dur: number): void {
  h.timeCur.textContent = h.fmtTime(cur);
  if (_seekbar && !_seekbar.isSeeking()) _seekbar.setProgress(cur);
  if (dur) drawWaveform(cur / dur);
}

function renderBuffered(h: TimelineHooks): void {
  if (!_seekbar) return;
  const p = h.player;
  _seekbar.setBuffered(bufferedSpans(p.buffered, isFinite(p.duration) ? p.duration : h.getItemDuration()));
}

function onTimeUpdate(h: TimelineHooks): void {
  const p = h.player;
  const dur = isFinite(p.duration) ? p.duration : h.getItemDuration();
  if (!dur) return;
  renderPos(h, p.currentTime, dur);
  h.saveProgressDebounced();
  h.updateSkipIntroBtn();
  /* Crossfade near end; skip for video and repeat-one. */
  const s = getState();
  if (h.crossfadeDuration > 0 && !isCrossfading() && !h.isVideoPlayer && !(s && s.repeatMode === "one")) {
    const remaining = p.duration - p.currentTime;
    if (remaining > 0 && remaining <= h.crossfadeDuration && p.duration > h.crossfadeDuration + 5) {
      h.startCrossfade();
    }
  }
}

/** Seek player (+ bg audio) to *t* and update UI immediately. */
function seekTo(h: TimelineHooks, t: number): void {
  try {
    h.player.currentTime = t;
  } catch {
    /* not seekable yet */
  }
  const bg = getBgAudio();
  if (bg) {
    try {
      bg.currentTime = t;
    } catch {
      /* ignore */
    }
  }
  const d = effectiveDuration(h);
  h.timeCur.textContent = h.fmtTime(t);
  if (_seekbar) _seekbar.setProgress(t);
  if (d) drawWaveform(t / d);
}

function initTrackSeek(h: TimelineHooks): void {
  if (_seekbar) _seekbar.destroy();
  _seekbar = null;
  if (!h.track) return;
  _seekbar = createSeekbar(h.track, {
    duration: () => effectiveDuration(h) || null,
    onSeek: (t) => seekTo(h, t),
    onSeekEnd: () => h.saveProgressNow(),
    onHover: h.onHover ? (t, x, w) => h.onHover!(t, x, w) : undefined,
    onLeave: h.onLeave,
    keyStep: KEY_SEEK_STEP,
  });
}

/** Keep bar/time/waveform in sync while bg audio plays in a hidden tab. */
export function syncFromBgAudio(h: Pick<TimelineHooks, "timeCur" | "fmtTime">): void {
  const bg = getBgAudio();
  if (!bg || bg.muted || !document.hidden || !isFinite(bg.duration)) return;
  h.timeCur.textContent = h.fmtTime(bg.currentTime);
  if (_seekbar) _seekbar.setProgress(bg.currentTime);
  drawWaveform(bg.currentTime / bg.duration);
}

export function initTimeline(h: TimelineHooks): void {
  const p = h.player;
  initTrackSeek(h);
  p.addEventListener("timeupdate", () => onTimeUpdate(h));
  /* Buffered ranges grow while paused/seeking -> redraw bar. */
  p.addEventListener("progress", () => {
    if (document.hidden) return;
    renderBuffered(h);
    const d = isFinite(p.duration) ? p.duration : h.getItemDuration();
    if (d) drawWaveform(p.currentTime / d);
  });
  p.addEventListener("loadedmetadata", () => {
    if (isFinite(p.duration)) h.setItemDuration(p.duration);
    const d = isFinite(p.duration) ? p.duration : h.getItemDuration();
    h.timeDur.textContent = h.fmtTime(d);
    renderBuffered(h);
    if (_seekbar) _seekbar.setProgress(p.currentTime || 0);
  });

  /* Flush progress on hide/unload (5s debounce would be lost on mobile). */
  const flush = (): void => {
    cancelProgressTimer();
    h.saveProgressNow();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flush();
  });
  window.addEventListener("pagehide", flush);

  if (h.isVideoPlayer) setInterval(() => syncFromBgAudio(h), 1000);
}
