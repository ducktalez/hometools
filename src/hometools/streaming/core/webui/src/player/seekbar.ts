/**
 * Core seekbar: track + progress + layer slots (waveform, marks, overlay).
 * Pointer seek with capture (no document listeners -> works in PiP doc).
 * `seekable: false` = live (no seek, no hover time).
 * `keyStep` > 0 = focusable slider (role/aria, Arrow/Home/End keys).
 * Host markup via `seekbarHtml()`, behaviour via `createSeekbar(el, opts)`.
 */
import { fmtTime, seekFraction } from "./time";
import { splitSpans, type Span } from "./buffered";

export interface SeekbarOpts {
  /** Known duration or null. */
  duration(): number | null;
  onSeek(t: number): void;
  /** Drag released / key seek done (e.g. persist position). */
  onSeekEnd?(): void;
  /** Pointer over track (not dragging overlay). *target* = hovered element. */
  onHover?(t: number, x: number, width: number, target: HTMLElement): void;
  onLeave?(): void;
  /** pointerdown on matching targets does not seek (marks, pills, pins). */
  ignore?: string;
  seekable?: boolean;
  /** Seconds per arrow key; 0/unset = no keyboard (host handles keys). */
  keyStep?: number;
}

/** Key -> target time (null = not a seek key). Pure. */
export function keySeekTarget(key: string, cur: number, dur: number, step: number): number | null {
  if (!dur || step <= 0) return null;
  const c = Math.max(0, Math.min(cur, dur));
  switch (key) {
    case "ArrowLeft":
    case "ArrowDown":
      return Math.max(0, c - step);
    case "ArrowRight":
    case "ArrowUp":
      return Math.min(dur, c + step);
    case "PageDown":
      return Math.max(0, c - step * 6);
    case "PageUp":
      return Math.min(dur, c + step * 6);
    case "Home":
      return 0;
    case "End":
      return dur;
    default:
      return null;
  }
}

export interface Seekbar {
  el: HTMLElement;
  marks: HTMLElement;
  wave: HTMLElement;
  setProgress(cur: number): void;
  /** Buffered spans (fractions). null/empty = unknown: plain progress fill. */
  setBuffered(spans: Span[] | null): void;
  /** Time at client x (null without duration). */
  timeAt(clientX: number): number | null;
  isSeeking(): boolean;
  destroy(): void;
}

/** Track inner markup; host element gets class `ht-pl-seek`. */
export function seekbarHtml(): string {
  return (
    '<div class="ht-pl-wave"></div><div class="ht-pl-buffered"></div><div class="ht-pl-progress"></div>' +
    '<div class="ht-pl-marks"></div><div class="ht-pl-handle"></div><div class="ht-pl-over"></div>'
  );
}

export function createSeekbar(el: HTMLElement, opts: SeekbarOpts): Seekbar {
  el.classList.add("ht-pl-seek");
  if (!el.querySelector(".ht-pl-progress")) el.insertAdjacentHTML("beforeend", seekbarHtml());
  const progress = el.querySelector<HTMLElement>(".ht-pl-progress") as HTMLElement;
  const marks = el.querySelector<HTMLElement>(".ht-pl-marks") as HTMLElement;
  const wave = el.querySelector<HTMLElement>(".ht-pl-wave") as HTMLElement;
  let bufLayer = el.querySelector<HTMLElement>(".ht-pl-buffered");
  if (!bufLayer) {
    progress.insertAdjacentHTML("beforebegin", '<div class="ht-pl-buffered"></div>');
    bufLayer = el.querySelector<HTMLElement>(".ht-pl-buffered") as HTMLElement;
  }
  const handle = el.querySelector<HTMLElement>(".ht-pl-handle");
  if (!handle) progress.insertAdjacentHTML("afterend", '<div class="ht-pl-handle"></div>');
  const handleEl = handle || (el.querySelector<HTMLElement>(".ht-pl-handle") as HTMLElement);
  const seekable = opts.seekable !== false;
  const keyStep = seekable && opts.keyStep && opts.keyStep > 0 ? opts.keyStep : 0;
  el.classList.toggle("live", !seekable);
  if (keyStep) {
    el.setAttribute("role", "slider");
    el.tabIndex = 0;
    if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", "Position");
    el.setAttribute("aria-valuemin", "0");
  }
  let seeking: number | null = null;
  let spans: Span[] | null = null;
  let lastCur = 0;
  let lastBufHtml = "";

  /** Segments: played+buffered = `.played`, ahead+buffered = faint. */
  function renderBuffered(): void {
    const d = opts.duration();
    const on = seekable && !!d && !!spans && spans.length > 0;
    el.classList.toggle("buf", on);
    let html = "";
    if (on && spans && d) {
      const sp = splitSpans(spans, Math.max(0, Math.min(lastCur, d)) / d);
      const seg = (cls: string, [s, e]: Span) =>
        '<div class="' + cls + '" style="left:' + (s * 100).toFixed(2) + "%;width:" + ((e - s) * 100).toFixed(2) + '%"></div>';
      html = sp.played.map((x) => seg("ht-pl-buf played", x)).join("") + sp.ahead.map((x) => seg("ht-pl-buf", x)).join("");
    }
    if (html !== lastBufHtml) {
      (bufLayer as HTMLElement).innerHTML = html;
      lastBufHtml = html;
    }
  }

  function timeAt(clientX: number): number | null {
    const d = opts.duration();
    if (!d) return null;
    const r = el.getBoundingClientRect();
    return seekFraction(clientX, r.left, r.width) * d;
  }

  function seekTo(clientX: number): void {
    const t = timeAt(clientX);
    if (t === null) return;
    opts.onSeek(t);
  }

  function onDown(e: PointerEvent): void {
    if (!seekable || e.button !== 0) return;
    if (opts.ignore && (e.target as HTMLElement).closest(opts.ignore) && e.clientY < el.getBoundingClientRect().top) return;
    e.preventDefault();
    seeking = e.pointerId;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
    el.classList.add("seeking");
    seekTo(e.clientX);
  }

  function onMove(e: PointerEvent): void {
    if (seekable && opts.onHover) {
      const t = timeAt(e.clientX);
      if (t !== null) {
        const r = el.getBoundingClientRect();
        opts.onHover(t, Math.max(0, Math.min(r.width, e.clientX - r.left)), r.width, e.target as HTMLElement);
      }
    }
    if (seeking === e.pointerId) seekTo(e.clientX);
  }

  function onUp(e: PointerEvent): void {
    if (seeking !== e.pointerId) return;
    seeking = null;
    el.classList.remove("seeking");
    if (opts.onSeekEnd) opts.onSeekEnd();
  }

  function onKey(e: KeyboardEvent): void {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const d = opts.duration();
    const t = keySeekTarget(e.key, lastCur, d || 0, keyStep);
    if (t === null) return;
    e.preventDefault();
    e.stopPropagation();
    opts.onSeek(t);
    if (opts.onSeekEnd) opts.onSeekEnd();
  }

  function onLeave(): void {
    if (seeking === null && opts.onLeave) opts.onLeave();
  }

  el.addEventListener("pointerdown", onDown);
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerup", onUp);
  el.addEventListener("pointercancel", onUp);
  el.addEventListener("pointerleave", onLeave);
  if (keyStep) el.addEventListener("keydown", onKey);

  return {
    el,
    marks,
    wave,
    setProgress(cur: number) {
      const d = opts.duration();
      const pct = seekable && d ? (Math.max(0, Math.min(cur, d)) / d) * 100 : 0;
      progress.style.width = seekable ? pct.toFixed(2) + "%" : "100%";
      handleEl.style.left = pct.toFixed(2) + "%";
      handleEl.hidden = !seekable;
      lastCur = cur;
      if (keyStep) {
        el.setAttribute("aria-valuemax", String(Math.round(d || 0)));
        el.setAttribute("aria-valuenow", String(Math.round(Math.max(0, cur))));
        el.setAttribute("aria-valuetext", (fmtTime(cur) || "0:00") + " / " + (fmtTime(d || 0) || "0:00"));
      }
      renderBuffered();
    },
    setBuffered(s: Span[] | null) {
      spans = s;
      renderBuffered();
    },
    timeAt,
    isSeeking: () => seeking !== null,
    destroy() {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("keydown", onKey);
    },
  };
}
