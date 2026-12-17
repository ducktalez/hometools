/**
 * Core moment lane: marker bars in seekbar marks layer, bubble lane above
 * track, chip row, linked hover glow, playing-moment glow and WYSIWYG
 * lollipop pins on hover (1px stem at exact time, head at its outer edge).
 * Drag: start stem -> start (span: end fixed; point: moves); end stem or the
 * grip in the start pill -> end (only way to extend a point moment). Start head (pill) click -> editor. End head
 * (same size, span opacity) shows end time. Heads flip sideways on overlap/edge.
 * Pin drag via pointer capture (no document listeners -> PiP-safe);
 * live bar/pin update + `onPinMove(t)` (scrub preview/seek), commit on
 * pointerup via `actions.patch(id, {t, length})`.
 */
import { esc, fmtTime, type Icons } from "../time";
import { pctToStars } from "../../tags";
import {
  activeMoment,
  dragPin,
  hitMoment,
  layoutBubbles,
  markClass,
  markerStyle,
  markScore,
  momentRange,
  momentTitle,
  spanLen,
  type MomentActions,
  type MomentLike,
  type Span,
} from "./model";

/** Bubble lane: row height, stem gap below row 0, max rows. */
export const LANE_ROW_H = 22;
export const LANE_STEM = 40;
export const LANE_ROWS = 3;
/** Pill stays open this long after pointer left mark/pill (hover intent). */
export const PILL_HIDE_MS = 350;
/** Seekbar `ignore` selector: only lollipop heads; marks/stems never block seeking. */
export const LANE_NO_SEEK = ".ht-mom-pill, .ht-mom-hit";
/** Hover hit tolerance around points/edges (px). */
export const HOVER_TOL_PX = 5;
/** Min px between start/end heads. */
export const PIN_GAP = 2;
/** Pointer travel (px) before press on pin counts as drag (else click). */
export const DRAG_SLOP = 3;

export interface LaneEls {
  /** Highlight/active scope (player box). */
  scope: HTMLElement;
  /** Seekbar element (pill lives inside, positioned on it). */
  track: HTMLElement;
  /** Seekbar marks layer. */
  marks: HTMLElement;
  /** Bubble lane above track. */
  lane: HTMLElement;
  /** Chip row (optional). */
  chips?: HTMLElement | null;
}

export interface LaneOpts<M extends MomentLike> {
  icons: Icons;
  actions: MomentActions;
  duration(): number | null;
  /** Time at client x on track (seekbar.timeAt). */
  timeAt(clientX: number): number | null;
  /** Moment id in editor (chip state). */
  editing(): number | null;
  onEdit(id: number): void;
  /** Pin dragging at *t* (null = drag ended). */
  onPinMove?(t: number | null, m: M): void;
  /** Span editing allowed (pins shown). */
  editable?: boolean;
  /** Focused mark (chips show its stars). */
  focus?(): string | null;
}

export interface Lane<M extends MomentLike> {
  render(moments: M[]): void;
  layout(): void;
  setTime(time: number): void;
  /** Pointer target belongs to lane overlay (mark/pill) -> no scrub preview. */
  owns(target: Element | null): boolean;
  hidePill(): void;
  openChip(id: number | null): void;
  destroy(): void;
}

export function bubbleHtml(m: MomentLike): string {
  const text = (m.marks || []).join(", ") || m.note || "";
  if (!text) return ""; // untagged: hover lollipop on mark instead
  const cls = (m.is_thumb ? " thumb" : "") + (m.is_intro ? " intro" : "");
  return (
    '<span class="ht-mom-bubble' +
    cls +
    '" data-mid="' +
    m.id +
    '" title="' +
    esc(momentTitle(m)) +
    '">' +
    "<span>" + esc(text) + "</span>" +
    '</span><span class="ht-mom-stem' +
    cls +
    '" data-mid="' +
    m.id +
    '"></span>'
  );
}

export function chipHtml(m: MomentLike, icons: Icons, state: { editing: number | null; open: number | null; focus?: string | null }): string {
  const text = (m.marks || []).join(", ");
  const focus = state.focus ? pctToStars(markScore(m, state.focus)) : null;
  return (
    '<span class="ht-mom-chip' +
    (m.is_thumb ? " thumb" : "") +
    (m.is_intro ? " intro" : "") +
    (m.id === state.editing ? " editing" : "") +
    (m.id === state.open || m.id === state.editing ? " open" : "") +
    '" data-mid="' +
    m.id +
    '">' +
    '<button type="button" class="ht-mom-chip-t" data-t="' +
    m.t +
    '" title="' +
    esc(momentTitle(m)) +
    '">' +
    momentRange(m) +
    (m.is_intro ? icons.skipIntro || "" : "") +
    (m.is_thumb ? icons.image || "" : "") +
    (focus !== null ? ' <span class="ht-mom-chip-r" title="' + esc(state.focus + ": " + focus + "/5") + '">' + (icons.star || "") + focus + "</span>" : "") +
    (text ? ' <b class="ht-mom-chip-marks">' + esc(text) + "</b>" : "") +
    (m.note ? ' <i class="ht-mom-chip-note">' + esc(m.note) + "</i>" : "") +
    "</button>" +
    '<span class="ht-mom-chip-x"><button type="button" class="ht-mom-chip-edit" title="Bearbeiten (Marken, Länge, Kommentar, Löschen)">' +
    (icons.edit || "") +
    "</button></span></span>"
  );
}

export function markHtml(m: MomentLike, d: number | null): string {
  const style = markerStyle(m, d);
  if (style === null) return "";
  return (
    '<button type="button" class="' +
    markClass(m) +
    '" data-mid="' +
    m.id +
    '" data-t="' +
    m.t +
    '" style="' +
    style +
    '" aria-label="' +
    esc(momentTitle(m)) +
    '"></button>'
  );
}

export function pillHtml(): string {
  return (
    '<div class="ht-mom-pin start" hidden>' +
    '<div class="ht-mom-pill"><button type="button" class="ht-mom-pill-l" title="Bearbeiten"></button>' +
    '<span class="ht-mom-grip" data-pin="right" title="Ende ziehen"></span></div>' +
    '<span class="ht-mom-hit" data-pin="left" title="Start verschieben"></span>' +
    "</div>" +
    '<div class="ht-mom-pin end" hidden>' +
    '<div class="ht-mom-pill"><span class="ht-mom-pill-t"></span></div>' +
    '<span class="ht-mom-hit" data-pin="right" title="Ende verschieben"></span>' +
    "</div>"
  );
}

export function createMomentLane<M extends MomentLike>(els: LaneEls, opts: LaneOpts<M>): Lane<M> {
  const { scope, track, marks, lane } = els;
  const icons = opts.icons;
  const chips = els.chips || null;
  if (!track.querySelector(".ht-mom-pin")) track.insertAdjacentHTML("beforeend", pillHtml());
  const startPin = track.querySelector<HTMLElement>(".ht-mom-pin.start") as HTMLElement;
  const endPin = track.querySelector<HTMLElement>(".ht-mom-pin.end") as HTMLElement;
  const startHead = startPin.querySelector<HTMLElement>(".ht-mom-pill") as HTMLElement;
  const endHead = endPin.querySelector<HTMLElement>(".ht-mom-pill") as HTMLElement;
  const pillLabel = startPin.querySelector<HTMLElement>(".ht-mom-pill-l") as HTMLElement;
  const endLabel = endPin.querySelector<HTMLElement>(".ht-mom-pill-t") as HTMLElement;
  const pins = [startPin, endPin];
  const readonly = opts.editable === false;
  for (const p of pins) p.classList.toggle("ro", readonly);
  let list: M[] = [];
  let hlMid: string | null = null;
  let activeMid: number | null = null;
  let openMid: number | null = null;
  let pillMid: number | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let suppressClick = false;
  let drag: { id: number; side: "left" | "right"; pointer: number; x0: number; moved: boolean; orig: M; span: Span } | null = null;

  const byId = (id: number | null) => (id === null ? null : list.find((m) => m.id === id) || null);
  const all = (mid: string | number) => scope.querySelectorAll<HTMLElement>('[data-mid="' + mid + '"]');

  function render(moments: M[]): void {
    list = moments;
    const d = opts.duration();
    marks.innerHTML = moments.map((m) => markHtml(m, d)).join("");
    lane.innerHTML = d ? moments.map((m) => bubbleHtml(m)).join("") : "";
    if (chips) {
      const state = { editing: opts.editing(), open: openMid, focus: opts.focus ? opts.focus() : null };
      chips.innerHTML = moments.map((m) => chipHtml(m, icons, state)).join("");
    }
    activeMid = null;
    hlMid = null;
    if (pillMid !== null && !byId(pillMid)) hidePill();
    else if (pillMid !== null) placePill(byId(pillMid) as M);
    layout();
  }

  /** Bubbles above their marks (measure -> pack rows -> place stems). */
  function layout(): void {
    const d = opts.duration();
    const bubbles = Array.from(lane.querySelectorAll<HTMLElement>(".ht-mom-bubble"));
    const trackW = lane.clientWidth;
    if (!d || !bubbles.length || !trackW) {
      lane.style.height = "0px";
      return;
    }
    const boxes = bubbles.map((b) => {
      const m = byId(Number(b.dataset.mid));
      return { x: ((m ? m.t : 0) / d) * trackW, w: b.offsetWidth };
    });
    const slots = layoutBubbles(boxes, trackW, LANE_ROWS);
    let rows = 0;
    bubbles.forEach((b, i) => {
      const slot = slots[i];
      const stem = b.nextElementSibling as HTMLElement | null;
      const hide = slot.row < 0;
      b.hidden = hide;
      if (stem) stem.hidden = hide;
      if (hide) return;
      rows = Math.max(rows, slot.row + 1);
      const bottom = LANE_STEM + slot.row * LANE_ROW_H;
      b.style.left = slot.left + "px";
      b.style.bottom = bottom + "px";
      if (stem) {
        stem.style.left = boxes[i].x + "px";
        stem.style.height = bottom + "px";
      }
    });
    lane.style.height = rows ? LANE_STEM + rows * LANE_ROW_H + "px" : "0px";
  }

  function setActive(mid: number | null): void {
    if (mid === activeMid) return;
    if (activeMid !== null) all(activeMid).forEach((el) => el.classList.remove("active"));
    activeMid = mid;
    if (mid !== null) all(mid).forEach((el) => el.classList.add("active"));
  }

  function setHighlight(mid: string | null): void {
    if (mid === hlMid) return;
    if (hlMid) all(hlMid).forEach((el) => el.classList.remove("hl"));
    hlMid = mid;
    if (mid) all(mid).forEach((el) => el.classList.add("hl"));
  }

  // -- hover lollipops (start head = pill, end head = end time)

  function placePill(m: MomentLike): void {
    const d = opts.duration();
    if (!d) return;
    const len = spanLen(m);
    const showEnd = len > 0 || (!!drag && drag.side === "right" && drag.moved);
    for (const p of pins) {
      p.dataset.mid = String(m.id);
      p.classList.toggle("thumb", !!m.is_thumb);
      p.classList.toggle("intro", !!m.is_intro);
    }
    pillLabel.textContent = fmtTime(m.t);
    startHead.title = momentTitle(m);
    startPin.hidden = false;
    endPin.hidden = !showEnd;
    const w = track.clientWidth;
    const x0 = (m.t / d) * w;
    const x1 = ((m.t + len) / d) * w;
    startPin.style.left = x0 + "px";
    const hw = startHead.offsetWidth;
    // start head right of its stem, end head left of its stem; outward on overlap, inward at edges
    let flipStart = x0 + hw > w;
    let flipEnd = x1 - hw < 0;
    if (showEnd) {
      endPin.style.left = x1 + "px";
      endLabel.textContent = fmtTime(m.t + len);
      if (x1 - x0 < 2 * hw + PIN_GAP) {
        flipStart = x0 - hw >= 0;
        flipEnd = x1 + hw <= w;
      }
    }
    startHead.classList.toggle("flip", flipStart);
    endHead.classList.toggle("flip", flipEnd);
  }

  function showPill(id: number): void {
    cancelHide();
    const m = byId(id);
    if (!m) return;
    pillMid = id;
    placePill(m);
  }

  function hidePill(): void {
    cancelHide();
    if (drag) return;
    pillMid = null;
    for (const p of pins) {
      p.hidden = true;
      delete p.dataset.mid;
    }
  }

  function cancelHide(): void {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
  }

  function scheduleHide(): void {
    cancelHide();
    hideTimer = setTimeout(hidePill, PILL_HIDE_MS);
  }

  const overlay = (el: Element | null) => (el && el.closest ? el.closest<HTMLElement>(LANE_NO_SEEK) : null);

  /** Hover via pointer time (marks are pointer-transparent -> seekbar untouched). */
  function onTrackMove(e: PointerEvent): void {
    if (drag) return;
    if (overlay(e.target as Element)) return cancelHide(); // on a head
    const d = opts.duration();
    const w = track.clientWidth;
    const t = opts.timeAt(e.clientX);
    if (track.classList.contains("seeking") || !d || !w || t === null) return hidePill();
    const id = hitMoment(list, t, (HOVER_TOL_PX / w) * d);
    if (id === null) {
      if (pillMid !== null) scheduleHide();
      setHighlight(null);
      return;
    }
    setHighlight(String(id));
    if (id !== pillMid) showPill(id);
    else cancelHide();
  }

  function onTrackLeave(): void {
    if (drag) return;
    setHighlight(null);
    if (pillMid !== null) scheduleHide();
  }

  // -- pin drag (start: label/stem, end: grip/end lollipop)

  function updateDrag(span: Span): void {
    if (!drag) return;
    drag.span = span;
    const tmp = { ...drag.orig, t: span.t, length: span.length };
    const d = opts.duration();
    const style = markerStyle(tmp, d);
    marks.querySelectorAll<HTMLElement>('.ht-mom-mark[data-mid="' + drag.id + '"]').forEach((el) => {
      if (style !== null) el.setAttribute("style", style);
      el.className = markClass(tmp);
    });
    placePill(tmp);
  }

  function onPinDown(e: PointerEvent): void {
    const h = (e.target as HTMLElement).closest<HTMLElement>("[data-pin]");
    // press on the bar itself = seek (bubbles to seekbar); only heads above it are handles
    if (e.clientY >= track.getBoundingClientRect().top) return;
    e.stopPropagation();
    if (!h || e.button !== 0 || pillMid === null || readonly) return;
    const m = byId(pillMid);
    if (!m) return;
    e.preventDefault();
    try {
      h.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
    const side = h.dataset.pin === "right" ? "right" : "left";
    drag = { id: m.id, side, pointer: e.pointerId, x0: e.clientX, moved: false, orig: m, span: { t: m.t, length: spanLen(m) } };
    cancelHide();
  }

  function onPinMove(e: PointerEvent): void {
    if (!drag || e.pointerId !== drag.pointer) return;
    e.stopPropagation(); // track hover must not override pin preview
    if (!drag.moved && Math.abs(e.clientX - drag.x0) < DRAG_SLOP) return;
    if (!drag.moved) {
      drag.moved = true;
      for (const p of pins) p.classList.add("dragging");
    }
    const t = opts.timeAt(e.clientX);
    if (t === null) return;
    const span = dragPin(drag.side, drag.orig, t, opts.duration());
    updateDrag(span);
    if (opts.onPinMove) opts.onPinMove(drag.side === "left" ? span.t : span.t + span.length, drag.orig);
  }

  function onPinUp(e: PointerEvent): void {
    if (!drag || e.pointerId !== drag.pointer) return;
    const { id, orig, span, moved } = drag;
    drag = null;
    if (!moved) return; // plain click -> onClick
    for (const p of pins) p.classList.remove("dragging");
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    if (opts.onPinMove) opts.onPinMove(null, orig);
    const changed = Math.abs(span.t - orig.t) > 0.01 || Math.abs(span.length - spanLen(orig)) > 0.01;
    if (changed) void opts.actions.patch(id, { t: span.t, length: span.length });
    else placePill(orig);
  }

  // -- clicks (marks, bubbles, chips, pill label)

  function openChip(id: number | null): void {
    openMid = id;
    if (chips) chips.querySelectorAll<HTMLElement>(".ht-mom-chip").forEach((c) => c.classList.toggle("open", c.dataset.mid === String(id)));
  }

  function onClick(e: Event): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b) return;
    if (b === pillLabel) {
      if (!suppressClick && pillMid !== null) opts.onEdit(pillMid);
      return;
    }
    const chip = b.closest<HTMLElement>(".ht-mom-chip");
    if (chip && b.classList.contains("ht-mom-chip-edit")) return opts.onEdit(Number(chip.dataset.mid));
    if (!b.matches(".ht-mom-chip-t")) return;
    if (chip) openChip(Number(chip.dataset.mid));
    if (b.dataset.t !== undefined) opts.actions.seek(Number(b.dataset.t));
  }

  function onOver(e: Event): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-mid]");
    setHighlight(el && scope.contains(el) ? el.dataset.mid || null : null);
  }

  function onOut(e: PointerEvent): void {
    const to = e.relatedTarget as HTMLElement | null;
    const el = to && to.closest ? to.closest<HTMLElement>("[data-mid]") : null;
    if (!el || !scope.contains(el)) setHighlight(null);
  }

  const clickHosts = [startPin, ...(chips ? [chips] : [])];
  for (const h of clickHosts) h.addEventListener("click", onClick);
  track.addEventListener("pointermove", onTrackMove);
  track.addEventListener("pointerleave", onTrackLeave);
  for (const p of pins) {
    p.addEventListener("pointerdown", onPinDown);
    p.addEventListener("pointermove", onPinMove);
    p.addEventListener("pointerup", onPinUp);
    p.addEventListener("pointercancel", onPinUp);
  }
  scope.addEventListener("pointerover", onOver);
  scope.addEventListener("pointerout", onOut);

  return {
    render,
    layout,
    setTime(time: number) {
      setActive(activeMoment(list, time));
    },
    owns: (target) => !!overlay(target),
    hidePill,
    openChip,
    destroy() {
      cancelHide();
      drag = null;
      for (const h of clickHosts) h.removeEventListener("click", onClick);
      track.removeEventListener("pointermove", onTrackMove);
      track.removeEventListener("pointerleave", onTrackLeave);
      for (const p of pins) {
        p.removeEventListener("pointerdown", onPinDown);
        p.removeEventListener("pointermove", onPinMove);
        p.removeEventListener("pointerup", onPinUp);
        p.removeEventListener("pointercancel", onPinUp);
      }
      scope.removeEventListener("pointerover", onOver);
      scope.removeEventListener("pointerout", onOut);
    },
  };
}
