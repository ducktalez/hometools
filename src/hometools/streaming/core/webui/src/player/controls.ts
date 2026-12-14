/**
 * Core control bar: play/pause, time, hint, optional slots (intro-skip
 * toggle, extra), mute + volume (persisted per player key), fullscreen.
 * Capability flags hide disjoint controls (e.g. live channel: no time).
 * Markup via `controlsHtml()`, behaviour via `createControls(el, opts)`.
 */
import { fmtTime, type Icons } from "./time";

export interface ControlCaps {
  time?: boolean;
  volume?: boolean;
  fullscreen?: boolean;
  introSkip?: boolean;
}

export const DEFAULT_CAPS: Required<ControlCaps> = { time: true, volume: true, fullscreen: true, introSkip: false };

const HINT_MS = 3000;

export interface VolumeState {
  v: number;
  m: boolean;
}

export function parseVolume(raw: string | null): VolumeState | null {
  try {
    const s = JSON.parse(raw || "null") as VolumeState | null;
    return s && typeof s.v === "number" && s.v >= 0 && s.v <= 1 ? { v: s.v, m: !!s.m } : null;
  } catch {
    return null;
  }
}

function btn(cls: string, icon: string, label: string): string {
  return '<button type="button" class="ht-pl-btn ' + cls + '" aria-label="' + label + '" title="' + label + '">' + icon + "</button>";
}

export function controlsHtml(icons: Icons, caps: ControlCaps = {}): string {
  const c = { ...DEFAULT_CAPS, ...caps };
  return (
    '<div class="ht-pl-ctrl">' +
    btn("ht-pl-play", icons.play || "", "Abspielen/Pause (Leertaste)") +
    (c.time ? '<span class="ht-pl-time">0:00 / 0:00</span>' : "") +
    '<span class="ht-pl-hint"></span>' +
    '<span class="ht-pl-spacer"></span>' +
    '<span class="ht-pl-slot"></span>' +
    (c.introSkip ? btn("ht-pl-introskip", icons.skipIntro || "", "Intro automatisch überspringen") : "") +
    (c.volume
      ? btn("ht-pl-mute", icons.volume || "", "Ton an/aus") +
        '<input type="range" class="ht-pl-vol" min="0" max="1" step="0.05" value="1" aria-label="Lautstärke">'
      : "") +
    (c.fullscreen ? btn("ht-pl-fs", icons.fullscreen || "", "Vollbild (Doppelklick)") : "") +
    "</div>"
  );
}

export interface ControlsOpts {
  media: HTMLMediaElement;
  icons: Icons;
  duration(): number | null;
  /** localStorage key for volume/mute; null = not persisted. */
  volumeKey?: string | null;
  onFullscreen?(): void;
}

export interface Controls {
  el: HTMLElement;
  slot: HTMLElement;
  introBtn: HTMLButtonElement | null;
  fsBtn: HTMLButtonElement | null;
  hint(text: string): void;
  setTime(cur: number): void;
  setFullscreen(on: boolean): void;
  togglePlay(): void;
  destroy(): void;
}

export function createControls(el: HTMLElement, opts: ControlsOpts): Controls {
  const { media, icons } = opts;
  const q = <T extends HTMLElement>(sel: string) => el.querySelector<T>(sel);
  const playBtn = q<HTMLButtonElement>(".ht-pl-play");
  const timeEl = q(".ht-pl-time");
  const hintEl = q(".ht-pl-hint");
  const muteBtn = q<HTMLButtonElement>(".ht-pl-mute");
  const volEl = q<HTMLInputElement>(".ht-pl-vol");
  const fsBtn = q<HTMLButtonElement>(".ht-pl-fs");
  const introBtn = q<HTMLButtonElement>(".ht-pl-introskip");
  const slot = q(".ht-pl-slot") as HTMLElement;
  let hintTimer: ReturnType<typeof setTimeout> | null = null;

  function togglePlay(): void {
    if (media.paused) void media.play().catch(() => undefined);
    else media.pause();
  }

  function onPlayState(): void {
    const playing = !media.paused;
    if (playBtn) playBtn.innerHTML = playing ? icons.pause || "" : icons.play || "";
    el.classList.toggle("playing", playing);
  }

  function renderVolume(): void {
    const muted = media.muted || media.volume === 0;
    if (muteBtn) muteBtn.innerHTML = muted ? icons.muted || "" : icons.volume || "";
    if (volEl) volEl.value = String(muted ? 0 : media.volume);
  }

  function onVolume(): void {
    renderVolume();
    if (!opts.volumeKey) return;
    try {
      localStorage.setItem(opts.volumeKey, JSON.stringify({ v: media.volume, m: media.muted }));
    } catch {
      /* not remembered */
    }
  }

  function onVolInput(): void {
    if (!volEl) return;
    const v = Number(volEl.value);
    media.volume = v;
    media.muted = v === 0;
  }

  function onClick(e: Event): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b || !el.contains(b)) return;
    if (b === playBtn) togglePlay();
    else if (b === muteBtn) {
      media.muted = !(media.muted || media.volume === 0);
      if (!media.muted && media.volume === 0) media.volume = 1;
    } else if (b === fsBtn && opts.onFullscreen) opts.onFullscreen();
  }

  if (opts.volumeKey) {
    let saved: VolumeState | null = null;
    try {
      saved = parseVolume(localStorage.getItem(opts.volumeKey));
    } catch {
      /* storage blocked */
    }
    if (saved) {
      media.volume = saved.v;
      media.muted = saved.m;
    }
  }
  renderVolume();
  onPlayState();

  el.addEventListener("click", onClick);
  media.addEventListener("play", onPlayState);
  media.addEventListener("pause", onPlayState);
  media.addEventListener("volumechange", onVolume);
  if (volEl) volEl.addEventListener("input", onVolInput);

  return {
    el,
    slot,
    introBtn,
    fsBtn,
    hint(text: string) {
      if (!hintEl) return;
      hintEl.textContent = text;
      if (hintTimer) clearTimeout(hintTimer);
      hintTimer = setTimeout(() => (hintEl.textContent = ""), HINT_MS);
    },
    setTime(cur: number) {
      if (timeEl) timeEl.textContent = (fmtTime(cur) || "0:00") + " / " + (fmtTime(opts.duration() || 0) || "0:00");
    },
    setFullscreen(on: boolean) {
      if (fsBtn) fsBtn.innerHTML = on ? icons.shrink || "" : icons.fullscreen || "";
    },
    togglePlay,
    destroy() {
      if (hintTimer) clearTimeout(hintTimer);
      el.removeEventListener("click", onClick);
      media.removeEventListener("play", onPlayState);
      media.removeEventListener("pause", onPlayState);
      media.removeEventListener("volumechange", onVolume);
      if (volEl) volEl.removeEventListener("input", onVolInput);
    },
  };
}
