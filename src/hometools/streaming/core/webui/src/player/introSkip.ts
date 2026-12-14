/**
 * Intro auto-skip: global toggle (localStorage, default on) + media hook.
 * Rule = `introSkipTarget` (model): skip only when playback runs into the
 * intro, never after a user seek into it.
 */
import { introSkipTarget, type Span } from "./moments/model";

export const INTRO_SKIP_KEY = "hometools.player.introSkip";

export function loadIntroSkip(storage: Pick<Storage, "getItem"> | null = safeStorage()): boolean {
  try {
    return !storage || storage.getItem(INTRO_SKIP_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveIntroSkip(on: boolean, storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  try {
    if (storage) storage.setItem(INTRO_SKIP_KEY, on ? "1" : "0");
  } catch {
    /* not remembered */
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export interface IntroSkipOpts {
  media: HTMLMediaElement;
  /** Current item's intro span (null = none). */
  intro(): Span | null;
  onSkip?(to: number): void;
  /** Toggle button (gets `.on` + title). */
  button?: HTMLButtonElement | null;
}

export interface IntroSkip {
  enabled(): boolean;
  setEnabled(on: boolean): void;
  /** New media source: forget previous time. */
  reset(): void;
  destroy(): void;
}

export function createIntroSkip(opts: IntroSkipOpts): IntroSkip {
  const { media, button } = opts;
  let on = loadIntroSkip();
  let prev: number | null = null;
  let userSeek = false;
  let selfSeek = false;

  function renderBtn(): void {
    if (!button) return;
    button.classList.toggle("on", on);
    const label = on ? "Intro wird übersprungen (Klick: aus)" : "Intro nicht überspringen (Klick: an)";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(on));
  }

  function inIntro(t: number): boolean {
    const s = opts.intro();
    return !!s && s.length > 0 && t >= s.t && t < s.t + s.length;
  }

  function onSeeking(): void {
    if (selfSeek) {
      selfSeek = false;
      return;
    }
    userSeek = true;
    prev = null;
  }

  function onTime(): void {
    const cur = media.currentTime || 0;
    if (userSeek && !inIntro(cur)) userSeek = false;
    const to = on ? introSkipTarget(prev, cur, opts.intro(), userSeek) : null;
    prev = cur;
    if (to === null) return;
    selfSeek = true;
    media.currentTime = to;
    prev = to;
    if (opts.onSkip) opts.onSkip(to);
  }

  function reset(): void {
    prev = null;
    userSeek = false;
    selfSeek = false;
  }

  function onBtn(): void {
    on = !on;
    saveIntroSkip(on);
    renderBtn();
  }

  media.addEventListener("seeking", onSeeking);
  media.addEventListener("timeupdate", onTime);
  media.addEventListener("emptied", reset);
  if (button) button.addEventListener("click", onBtn);
  renderBtn();

  return {
    enabled: () => on,
    setEnabled(v: boolean) {
      on = v;
      saveIntroSkip(on);
      renderBtn();
    },
    reset,
    destroy() {
      media.removeEventListener("seeking", onSeeking);
      media.removeEventListener("timeupdate", onTime);
      media.removeEventListener("emptied", reset);
      if (button) button.removeEventListener("click", onBtn);
    },
  };
}
