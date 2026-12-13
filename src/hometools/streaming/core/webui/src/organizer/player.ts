/**
 * Organizer player: video + own control bar (no native controls -> one
 * timeline), moment lane (SoundCloud-style bubbles linked to timeline marks),
 * moment editor (marks + note + thumbnail flag), rating, tag row (core tags:
 * "+" vote toggle, manual add/remove),
 * keys M = moment + editor, T = thumbnail frame, prev/next, Esc closes.
 * Modes: "float" (default: draggable/resizable in-page window, grid stays
 * usable, keys only while window active), "pip" (Document Picture-in-Picture
 * window, button), "inline" (box in expanded 2x2 card via deps.inlineHost,
 * button), "overlay" (F). Document listeners bound only while needed (rule 14).
 */
import { api, streamUrl, type Moment, type MomentPatch, type OrgItem } from "./api";
import { tagPillHtml, type Tag } from "../tags";
import {
  activeMoment,
  esc,
  fmtTime,
  layoutBubbles,
  markClass,
  markerPct,
  mergeMarks,
  momentTitle,
  neighbour,
  parseMarks,
  THUMB_LABEL,
  starsHtml,
  type Icons,
} from "./format";

export type PlayerMode = "float" | "pip" | "inline" | "overlay";

interface DocPip {
  requestWindow(opts: { width: number; height: number }): Promise<Window>;
}

export const PIP_SIZE = { width: 720, height: 560 };
export const FLOAT_DEFAULT_W = 560;
export const FLOAT_MIN_W = 340;
export const FLOAT_MARGIN = 8;
const FLOAT_KEY = "hometools.organizer.float";
const VOLUME_KEY = "hometools.organizer.volume";
/** Bubble lane: row height, stem gap below row 0, max rows. */
export const LANE_ROW_H = 22;
export const LANE_STEM = 6;
export const LANE_ROWS = 3;

export interface FloatRect {
  x: number;
  y: number;
  w: number;
}

export function pipApi(w: Window = window): DocPip | null {
  return (w as unknown as { documentPictureInPicture?: DocPip }).documentPictureInPicture || null;
}

/** F / mode button target: float <-> overlay, pip/inline -> float. */
export function nextMode(mode: PlayerMode): PlayerMode {
  return mode === "float" ? "overlay" : "float";
}

export function modeButton(mode: PlayerMode): { icon: "fullscreen" | "shrink"; label: string } {
  return mode === "float" ? { icon: "fullscreen", label: "Großansicht (F)" } : { icon: "shrink", label: "Als Fenster (F)" };
}

/** Clamp float window (width *w*, height *h*) into viewport *vw* x *vh*. */
export function clampFloat(r: FloatRect, h: number, vw: number, vh: number, m = FLOAT_MARGIN): FloatRect {
  const w = Math.round(Math.max(Math.min(FLOAT_MIN_W, vw - 2 * m), Math.min(r.w, vw - 2 * m)));
  const x = Math.round(Math.max(m, Math.min(r.x, vw - w - m)));
  const y = Math.round(Math.max(m, Math.min(r.y, vh - Math.min(h, vh - 2 * m) - m)));
  return { x, y, w };
}

function loadFloat(): FloatRect | null {
  try {
    const r = JSON.parse(localStorage.getItem(FLOAT_KEY) || "null") as FloatRect | null;
    return r && [r.x, r.y, r.w].every((v) => typeof v === "number" && isFinite(v)) ? r : null;
  } catch {
    return null;
  }
}

function saveFloat(r: FloatRect): void {
  try {
    localStorage.setItem(FLOAT_KEY, JSON.stringify(r));
  } catch {
    /* storage full/blocked: position not remembered */
  }
}

export interface PlayerDeps {
  ids(): number[];
  item(id: number): OrgItem | undefined;
  onItemChanged(item: OrgItem): void;
  /** Expand card *id* (collapsing any other) and return it as host; null = not possible. */
  inlineHost(id: number): HTMLElement | null;
  /** Collapse expanded card. */
  inlineRelease(): void;
  /** Tag/mark vocabulary may have changed (filter refresh). */
  onTagsChanged?(): void;
}

export interface Player {
  open(id: number): void;
  close(): void;
  isOpen(): boolean;
  mode(): PlayerMode;
  /** Player consumes page keydown (other page shortcuts should stay quiet). */
  keysActive(): boolean;
  destroy(): void;
}

const SEEK_STEP = 5;

export function playerHtml(icons: Icons): string {
  const btn = (cls: string, icon: string, label: string, text = "") =>
    '<button type="button" class="org-btn ' + cls + '" aria-label="' + label + '" title="' + label + '">' + icon + text + "</button>";
  return (
    '<div class="org-player" hidden>' +
    '<div class="org-pl-box" role="dialog" aria-modal="true" tabindex="-1">' +
    '<div class="org-pl-head">' +
    btn("org-pl-prev", icons.prev, "Vorheriges (P)") +
    btn("org-pl-next", icons.next, "Nächstes (N)") +
    '<div class="org-pl-title"></div>' +
    '<span class="org-pl-rating"></span>' +
    btn("org-pl-pip", icons.pip, "Bild-im-Bild (eigenes Fenster)") +
    btn("org-pl-dock", icons.grid, "In Karte anzeigen (2x2)") +
    btn("org-pl-mode", icons.fullscreen, "Großansicht (F)") +
    btn("org-pl-close", icons.close, "Schließen (Esc)") +
    "</div>" +
    '<div class="org-pl-tags"><span class="org-pl-tagpills"></span>' +
    '<input type="text" class="org-pl-tagin" list="org-tags-dl" maxlength="200" autocomplete="off" ' +
    'placeholder="Tag hinzufügen…" aria-label="Tag hinzufügen"><datalist id="org-tags-dl"></datalist></div>' +
    '<video class="org-pl-video" playsinline preload="metadata"></video>' +
    '<div class="org-pl-track">' +
    '<div class="org-pl-lane"></div>' +
    '<div class="org-pl-timeline"><div class="org-pl-progress"></div><div class="org-pl-marks"></div>' +
    '<span class="org-pl-hover-t" hidden></span></div>' +
    '<svg class="org-pl-wires" aria-hidden="true"></svg>' +
    '<div class="org-pl-moments"></div>' +
    "</div>" +
    '<div class="org-pl-ctrl">' +
    btn("org-pl-play", icons.play, "Abspielen/Pause (Leertaste)") +
    '<span class="org-pl-time">0:00 / 0:00</span>' +
    '<span class="org-pl-spacer"></span>' +
    btn("org-pl-mute", icons.volume, "Ton an/aus") +
    '<input type="range" class="org-pl-vol" min="0" max="1" step="0.05" value="1" aria-label="Lautstärke">' +
    btn("org-pl-fs", icons.fullscreen, "Vollbild (Doppelklick)") +
    "</div>" +
    '<div class="org-pl-actions">' +
    btn("org-pl-moment", icons.bookmark, "Moment setzen (M)", "<span>Moment</span>") +
    btn("org-pl-thumb", icons.image, "Aktuelles Bild als Thumbnail (T)", "<span>" + THUMB_LABEL + "</span>") +
    '<span class="org-pl-hint"></span>' +
    "</div>" +
    '<div class="org-pl-editor" hidden>' +
    '<div class="org-ed-head">' +
    '<button type="button" class="org-ed-t"></button>' +
    btn("org-ed-thumb", icons.image, "Als Thumbnail setzen (genau 1 pro Video)", "<span>" + THUMB_LABEL + "</span>") +
    '<span class="org-pl-spacer"></span>' +
    btn("org-ed-del", icons.trash, "Moment löschen") +
    btn("org-ed-close", icons.close, "Editor schließen (Esc)") +
    "</div>" +
    '<div class="org-ed-marks"><span class="org-ed-pills"></span>' +
    '<input type="text" class="org-ed-input" list="org-marks-dl" maxlength="200" autocomplete="off" ' +
    'placeholder="Marke + Enter (z.B. Explosion, Schuss)" aria-label="Marken"></div>' +
    '<input type="text" class="org-ed-note" maxlength="500" placeholder="Kommentar (optional)" aria-label="Kommentar">' +
    '<datalist id="org-marks-dl"></datalist>' +
    "</div>" +
    '<div class="org-pl-resize" aria-hidden="true"></div>' +
    "</div></div>"
  );
}

/** Copy page styles into PiP document (same-origin rules inline, others via link). */
function copyStyles(target: Document): void {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const style = target.createElement("style");
      style.textContent = Array.from(sheet.cssRules)
        .map((r) => r.cssText)
        .join("\n");
      target.head.appendChild(style);
    } catch {
      if (!sheet.href) continue;
      const link = target.createElement("link");
      link.rel = "stylesheet";
      link.href = sheet.href;
      target.head.appendChild(link);
    }
  }
}

export function createPlayer(host: HTMLElement, icons: Icons, deps: PlayerDeps): Player {
  host.insertAdjacentHTML("beforeend", playerHtml(icons));
  const root = host.querySelector<HTMLElement>(".org-player") as HTMLElement;
  const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel) as T;
  const box = q(".org-pl-box");
  const modeBtn = q<HTMLButtonElement>(".org-pl-mode");
  const pipBtn = q<HTMLButtonElement>(".org-pl-pip");
  const dockBtn = q<HTMLButtonElement>(".org-pl-dock");
  const head = q(".org-pl-head");
  const resizer = q(".org-pl-resize");
  const video = q<HTMLVideoElement>(".org-pl-video");
  const titleEl = q(".org-pl-title");
  const ratingEl = q(".org-pl-rating");
  const timeline = q(".org-pl-timeline");
  const progress = q(".org-pl-progress");
  const marksEl = q(".org-pl-marks");
  const laneEl = q(".org-pl-lane");
  const trackEl = q(".org-pl-track");
  const wiresEl = q(".org-pl-wires");
  const hoverT = q(".org-pl-hover-t");
  const playBtn = q<HTMLButtonElement>(".org-pl-play");
  const timeEl = q(".org-pl-time");
  const muteBtn = q<HTMLButtonElement>(".org-pl-mute");
  const volEl = q<HTMLInputElement>(".org-pl-vol");
  const fsBtn = q<HTMLButtonElement>(".org-pl-fs");
  const momentsEl = q(".org-pl-moments");
  const hintEl = q(".org-pl-hint");
  const editor = q(".org-pl-editor");
  const edTime = q<HTMLButtonElement>(".org-ed-t");
  const edThumb = q<HTMLButtonElement>(".org-ed-thumb");
  const edPills = q(".org-ed-pills");
  const edInput = q<HTMLInputElement>(".org-ed-input");
  const edNote = q<HTMLInputElement>(".org-ed-note");
  const datalist = q("#org-marks-dl");
  const tagPills = q(".org-pl-tagpills");
  const tagIn = q<HTMLInputElement>(".org-pl-tagin");
  const tagDl = q("#org-tags-dl");
  let editMid: number | null = null;
  let hlMid: string | null = null;
  let activeMid: number | null = null;
  let seeking: number | null = null;
  // lane width -> relayout bubbles; box height (editor/chips) -> keep float window inside viewport
  const resizeObs = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onBoxResize) : null;
  let current: OrgItem | null = null;
  let hintTimer: ReturnType<typeof setTimeout> | null = null;
  let isOpen = false;
  let mode: PlayerMode = "float";
  let hostId: number | null = null;
  let pipWin: Window | null = null;
  let keyDoc: Document | null = null;
  // float: window "focused" (last pointerdown inside) -> player owns keys
  let floatActive = false;
  let floatRect: FloatRect | null = loadFloat();
  let floatBound = false;
  let drag: { resize: boolean; px: number; py: number; r: FloatRect } | null = null;

  function bindKeys(doc: Document | null): void {
    if (keyDoc === doc) return;
    if (keyDoc) keyDoc.removeEventListener("keydown", onKey);
    keyDoc = doc;
    if (doc) doc.addEventListener("keydown", onKey);
  }

  function setActive(on: boolean): void {
    floatActive = on;
    box.classList.toggle("active", on);
  }

  function onDocDown(e: PointerEvent): void {
    setActive(box.contains(e.target as Node));
  }

  function applyFloat(r: FloatRect): void {
    box.style.width = r.w + "px";
    const c = clampFloat(r, box.offsetHeight, window.innerWidth, window.innerHeight);
    if (c.w !== r.w) box.style.width = c.w + "px";
    box.style.left = c.x + "px";
    box.style.top = c.y + "px";
    floatRect = c;
  }

  function onWinResize(): void {
    if (floatRect) applyFloat(floatRect);
  }

  function bindFloat(on: boolean): void {
    if (floatBound === on) return;
    floatBound = on;
    if (on) {
      document.addEventListener("pointerdown", onDocDown, true);
      window.addEventListener("resize", onWinResize);
    } else {
      document.removeEventListener("pointerdown", onDocDown, true);
      window.removeEventListener("resize", onWinResize);
    }
  }

  function floatIn(): void {
    if (box.parentElement !== document.body) document.body.appendChild(box);
    if (floatRect) return applyFloat(floatRect);
    // first time: bottom-right corner
    const w = Math.min(FLOAT_DEFAULT_W, window.innerWidth - 2 * FLOAT_MARGIN);
    box.style.width = w + "px";
    const m = 2 * FLOAT_MARGIN;
    applyFloat({ x: window.innerWidth - w - m, y: window.innerHeight - box.offsetHeight - m, w });
  }

  function floatOut(): void {
    drag = null;
    box.style.removeProperty("width");
    box.style.removeProperty("left");
    box.style.removeProperty("top");
  }

  function onDragStart(e: PointerEvent): void {
    if (mode !== "float" || !floatRect || e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    const resize = el === resizer;
    if (!resize && (e.target as HTMLElement).closest("button, .org-pl-rating")) return;
    e.preventDefault();
    drag = { resize, px: e.clientX, py: e.clientY, r: floatRect };
    el.setPointerCapture(e.pointerId);
    box.classList.add("dragging");
  }

  function onDragMove(e: PointerEvent): void {
    if (!drag) return;
    const dx = e.clientX - drag.px;
    const dy = e.clientY - drag.py;
    const r = drag.r;
    applyFloat(drag.resize ? { ...r, w: r.w + dx } : { ...r, x: r.x + dx, y: r.y + dy });
  }

  function onDragEnd(): void {
    if (!drag) return;
    drag = null;
    box.classList.remove("dragging");
    if (floatRect) saveFloat(floatRect);
  }

  function release(): void {
    if (hostId === null) return;
    hostId = null;
    deps.inlineRelease();
  }

  /** Open PiP window; requestWindow is called synchronously (needs user gesture). */
  async function enterPip(): Promise<boolean> {
    if (pipWin) return true;
    const dpip = pipApi();
    if (!dpip) return false;
    try {
      const w = await dpip.requestWindow(PIP_SIZE);
      copyStyles(w.document);
      w.document.title = "Organizer";
      w.document.body.className = "org-body org-pip-body";
      w.addEventListener("pagehide", onPipHide);
      pipWin = w;
      return true;
    } catch {
      return false;
    }
  }

  function leavePip(): void {
    if (!pipWin) return;
    const w = pipWin;
    pipWin = null;
    w.removeEventListener("pagehide", onPipHide);
    root.appendChild(box);
    w.close();
  }

  // PiP window closed by user (X or "back to tab") -> stop player.
  function onPipHide(): void {
    if (!pipWin) return;
    pipWin = null;
    root.appendChild(box);
    close();
  }

  /** Put box where *mode* wants it for item *id*; inline falls back to float if card can't host. */
  function place(id: number): void {
    if (mode !== "pip") leavePip();
    if (mode === "inline" && hostId !== id) {
      const host = deps.inlineHost(id);
      if (host) {
        host.appendChild(box);
        hostId = id;
      } else mode = "float";
    }
    if (mode !== "inline") release();
    if (mode === "overlay" && box.parentElement !== root) root.appendChild(box);
    if (mode === "pip" && pipWin && box.ownerDocument !== pipWin.document) pipWin.document.body.appendChild(box);
    root.hidden = mode !== "overlay";
    document.body.classList.toggle("org-modal-open", mode === "overlay");
    box.classList.toggle("inline", mode === "inline");
    box.classList.toggle("pip", mode === "pip");
    box.classList.toggle("float", mode === "float");
    box.setAttribute("aria-modal", String(mode === "overlay"));
    if (mode === "float") floatIn();
    else floatOut();
    bindFloat(mode === "float");
    bindKeys(mode === "pip" && pipWin ? pipWin.document : document);
    const mb = modeButton(mode);
    modeBtn.innerHTML = icons[mb.icon];
    modeBtn.title = mb.label;
    modeBtn.setAttribute("aria-label", mb.label);
    pipBtn.hidden = mode === "pip" || !pipApi();
    dockBtn.hidden = mode === "inline";
    fsBtn.hidden = mode === "pip";
    requestAnimationFrame(() => layoutLane());
  }

  async function setMode(next: PlayerMode, id: number): Promise<void> {
    if (next === "pip" && !(await enterPip())) next = "float";
    if (!isOpen) {
      if (pipWin) leavePip();
      return;
    }
    mode = next;
    setActive(mode === "float");
    place(current ? current.id : id);
    if (mode === "inline") box.scrollIntoView({ block: "nearest" });
  }

  function toggleMode(): void {
    if (current) void setMode(nextMode(mode), current.id);
  }

  const duration = () => (current && current.duration) || (isFinite(video.duration) ? video.duration : null);

  function hint(text: string): void {
    hintEl.textContent = text;
    if (hintTimer) clearTimeout(hintTimer);
    hintTimer = setTimeout(() => (hintEl.textContent = ""), 3000);
  }

  function bubbleHtml(m: Moment): string {
    const text = (m.marks || []).join(", ") || m.note;
    if (!text && !m.is_thumb) return "";
    return (
      '<button type="button" class="org-bubble' +
      (m.is_thumb ? " thumb" : "") +
      '" data-mid="' +
      m.id +
      '" data-t="' +
      m.t +
      '" title="' +
      esc(momentTitle(m)) +
      '">' +
      (m.is_thumb ? icons.image : "") +
      (text ? "<span>" + esc(text) + "</span>" : "") +
      '</button><span class="org-stem' +
      (m.is_thumb ? " thumb" : "") +
      '" data-mid="' +
      m.id +
      '"></span>'
    );
  }

  function chipHtml(m: Moment): string {
    const text = (m.marks || []).join(", ");
    return (
      '<span class="org-chip' +
      (m.is_thumb ? " thumb" : "") +
      (m.id === editMid ? " editing" : "") +
      '" data-mid="' +
      m.id +
      '">' +
      '<button type="button" class="org-chip-t" data-t="' +
      m.t +
      '" title="' +
      esc(momentTitle(m)) +
      '">' +
      fmtTime(m.t) +
      (m.is_thumb ? icons.image : "") +
      (text ? ' <b class="org-chip-marks">' + esc(text) + "</b>" : "") +
      (m.note ? ' <i class="org-chip-note">' + esc(m.note) + "</i>" : "") +
      "</button>" +
      '<button type="button" class="org-chip-edit" title="Bearbeiten (Marken, Kommentar, Löschen)">' +
      icons.edit +
      "</button></span>"
    );
  }

  function renderMoments(): void {
    if (!current) return;
    const d = duration();
    const ms = current.moments;
    marksEl.innerHTML = ms
      .map((m) => {
        const pct = markerPct(m.t, d);
        return pct === null
          ? ""
          : '<button type="button" class="' +
              markClass(m) +
              '" data-mid="' +
              m.id +
              '" data-t="' +
              m.t +
              '" style="left:' +
              pct.toFixed(2) +
              '%" title="' +
              esc(momentTitle(m)) +
              '"></button>';
      })
      .join("");
    laneEl.innerHTML = d ? ms.map(bubbleHtml).join("") : "";
    momentsEl.innerHTML = ms.map(chipHtml).join("");
    activeMid = null;
    hlMid = null;
    layoutLane();
    onTime();
    renderEditor();
  }

  /** Position bubbles above their marks (measure -> pack rows -> place stems). */
  function layoutLane(): void {
    const d = duration();
    const bubbles = Array.from(laneEl.querySelectorAll<HTMLElement>(".org-bubble"));
    const trackW = laneEl.clientWidth;
    if (!current || !d || !bubbles.length || !trackW) {
      laneEl.style.height = "0px";
      layoutWires();
      return;
    }
    const byId = new Map(current.moments.map((m) => [String(m.id), m]));
    const boxes = bubbles.map((b) => {
      const m = byId.get(b.dataset.mid || "");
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
    laneEl.style.height = rows ? LANE_STEM + rows * LANE_ROW_H + "px" : "0px";
    layoutWires();
  }

  /** Curves timeline mark -> chip (below), same colour classes as marks; chips scrolled out = no wire. */
  function layoutWires(): void {
    const tr = trackEl.getBoundingClientRect();
    const list = momentsEl.getBoundingClientRect();
    const y0 = timeline.getBoundingClientRect().bottom - tr.top;
    let html = "";
    if (tr.width) {
      for (const chip of Array.from(momentsEl.querySelectorAll<HTMLElement>(".org-chip"))) {
        const mid = chip.dataset.mid || "";
        const mark = marksEl.querySelector<HTMLElement>('[data-mid="' + mid + '"]');
        const cr = chip.getBoundingClientRect();
        if (!mark || cr.bottom <= list.top || cr.top >= list.bottom) continue;
        const mr = mark.getBoundingClientRect();
        const x0 = mr.left + mr.width / 2 - tr.left;
        const x1 = cr.left + Math.min(14, cr.width / 2) - tr.left;
        const y1 = Math.max(cr.top, list.top) - tr.top;
        const dy = Math.max(4, (y1 - y0) / 2);
        const cls =
          "org-wire" +
          (chip.classList.contains("thumb") ? " thumb" : "") +
          (mid === hlMid ? " hl" : "") +
          (mid === String(activeMid) ? " active" : "");
        html +=
          '<path class="' + cls + '" data-mid="' + mid + '" d="M' + x0.toFixed(1) + " " + y0.toFixed(1) +
          " C" + x0.toFixed(1) + " " + (y0 + dy).toFixed(1) + " " + x1.toFixed(1) + " " + (y1 - dy).toFixed(1) +
          " " + x1.toFixed(1) + " " + y1.toFixed(1) + '"/>';
      }
    }
    wiresEl.innerHTML = html;
  }

  function onBoxResize(): void {
    layoutLane();
    if (mode === "float" && floatRect && !drag && isOpen) applyFloat(floatRect);
  }

  function setHighlight(mid: string | null): void {
    if (mid === hlMid) return;
    if (hlMid) box.querySelectorAll('[data-mid="' + hlMid + '"]').forEach((el) => el.classList.remove("hl"));
    hlMid = mid;
    if (mid) box.querySelectorAll('[data-mid="' + mid + '"]').forEach((el) => el.classList.add("hl"));
  }

  function onOver(e: Event): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-mid]");
    setHighlight(el && box.contains(el) ? el.dataset.mid || null : null);
  }

  function onOut(e: PointerEvent): void {
    const to = e.relatedTarget as HTMLElement | null;
    const el = to && to.closest ? to.closest<HTMLElement>("[data-mid]") : null;
    if (!el || !box.contains(el)) setHighlight(null);
  }

  function setActiveMoment(mid: number | null): void {
    if (mid === activeMid) return;
    if (activeMid !== null) box.querySelectorAll('[data-mid="' + activeMid + '"]').forEach((el) => el.classList.remove("active"));
    activeMid = mid;
    if (mid !== null) box.querySelectorAll('[data-mid="' + mid + '"]').forEach((el) => el.classList.add("active"));
  }

  // -- editor

  function editing(): Moment | null {
    return (current && editMid !== null && current.moments.find((m) => m.id === editMid)) || null;
  }

  function renderEditor(): void {
    const m = editing();
    if (!m) {
      if (editMid !== null) closeEditor();
      return;
    }
    editor.hidden = false;
    edTime.textContent = fmtTime(m.t);
    edTime.dataset.t = String(m.t);
    edThumb.classList.toggle("on", m.is_thumb);
    edThumb.title = m.is_thumb ? "Thumbnail dieses Videos (anderen Moment wählen zum Wechseln)" : "Als Thumbnail setzen (genau 1 pro Video)";
    edPills.innerHTML = (m.marks || [])
      .map(
        (name, i) =>
          '<span class="org-pill">' +
          esc(name) +
          '<button type="button" class="org-pill-x" data-i="' +
          i +
          '" aria-label="Entfernen" title="Entfernen">' +
          icons.close +
          "</button></span>"
      )
      .join("");
    if (edNote.ownerDocument.activeElement !== edNote) edNote.value = m.note || "";
  }

  function openEditor(mid: number, focus = true): void {
    editMid = mid;
    edInput.value = "";
    edNote.value = "";
    momentsEl.querySelectorAll(".org-chip").forEach((c) => c.classList.toggle("editing", (c as HTMLElement).dataset.mid === String(mid)));
    renderEditor();
    if (focus && !editor.hidden) edInput.focus();
  }

  function closeEditor(): void {
    editMid = null;
    editor.hidden = true;
    edInput.value = "";
    momentsEl.querySelectorAll(".org-chip.editing").forEach((c) => c.classList.remove("editing"));
    if (editor.contains(box.ownerDocument.activeElement)) box.focus();
  }

  async function patchEditing(patch: MomentPatch, marksChanged = false): Promise<void> {
    const m = editing();
    if (!m) return;
    try {
      const r = await api.patchMoment(m.id, patch);
      setMoments(r.moments, r.tags);
      if (marksChanged) marksDirty();
    } catch (err) {
      hint("Fehler: " + (err as Error).message);
    }
  }

  function addMarks(text: string): void {
    const m = editing();
    const add = parseMarks(text);
    if (!m || !add.length) return;
    void patchEditing({ marks: mergeMarks(m.marks || [], add) }, true);
  }

  function removeMark(i: number): void {
    const m = editing();
    if (!m || !m.marks || i < 0 || i >= m.marks.length) return;
    void patchEditing({ marks: m.marks.filter((_, j) => j !== i) }, true);
  }

  function onEdKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (t === edInput) {
      if (e.key === "Enter") {
        e.preventDefault();
        const v = edInput.value.trim();
        edInput.value = "";
        if (v) addMarks(v);
        else closeEditor();
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeEditor();
      } else if (e.key === "Backspace" && !edInput.value) {
        const m = editing();
        if (m && m.marks && m.marks.length) removeMark(m.marks.length - 1);
      } else return;
      e.stopPropagation();
    } else if (t === edNote) {
      if (e.key === "Enter") {
        e.preventDefault();
        edNote.blur();
      } else if (e.key === "Escape") {
        e.preventDefault();
        const m = editing();
        edNote.value = (m && m.note) || "";
        closeEditor();
      } else return;
      e.stopPropagation();
    }
  }

  function onNoteChange(): void {
    const m = editing();
    const note = edNote.value.trim();
    if (m && note !== (m.note || "")) void patchEditing({ note });
  }

  let vocabSeq = 0;
  async function loadVocab(): Promise<void> {
    const seq = ++vocabSeq;
    try {
      const [marks, tags] = await Promise.all([api.marks(), api.tags()]);
      if (seq !== vocabSeq) return;
      datalist.innerHTML = marks.map((v) => '<option value="' + esc(v.name) + '"></option>').join("");
      const names = new Map<string, string>();
      for (const t of tags) if (!names.has(t.name.toLowerCase())) names.set(t.name.toLowerCase(), t.name);
      tagDl.innerHTML = Array.from(names.values())
        .map((n) => '<option value="' + esc(n) + '"></option>')
        .join("");
    } catch {
      /* autocomplete optional */
    }
  }

  function marksDirty(): void {
    void loadVocab();
    if (deps.onTagsChanged) deps.onTagsChanged();
  }

  function renderTags(): void {
    const tags = (current && current.tags) || [];
    tagPills.innerHTML = tags.map((t) => tagPillHtml(t, icons, { vote: true, remove: t.source === "manual" })).join("");
  }

  function renderHead(): void {
    if (!current) return;
    titleEl.textContent = current.title;
    titleEl.title = current.rel_path;
    ratingEl.innerHTML = starsHtml(current.rating, icons);
    renderTags();
  }

  async function tagCall(call: Promise<{ tags: Tag[] }>): Promise<void> {
    if (!current) return;
    const id = current.id;
    try {
      const r = await call;
      if (current && current.id === id) update({ ...current, tags: r.tags });
      else {
        const it = deps.item(id);
        if (it) deps.onItemChanged({ ...it, tags: r.tags });
      }
      marksDirty();
    } catch (err) {
      hint("Fehler: " + (err as Error).message);
    }
  }

  function addTags(text: string): void {
    if (!current) return;
    const id = current.id;
    const names = parseMarks(text);
    void names.reduce<Promise<void>>((chain, name) => chain.then(() => tagCall(api.addTag(id, name))), Promise.resolve());
  }

  function onTagPillClick(b: HTMLElement): boolean {
    const pill = b.closest<HTMLElement>(".tag-pill");
    if (!pill || !current) return false;
    const kind = pill.dataset.kind || "";
    const name = pill.dataset.name || "";
    if (b.classList.contains("tag-x")) {
      void tagCall(api.removeTag(current.id, name));
      return true;
    }
    if (b.classList.contains("tag-vote")) {
      const tag = (current.tags || []).find((t) => t.kind === kind && t.name === name);
      void tagCall(api.voteTag(current.id, kind, name, tag && tag.my_vote > 0 ? 0 : 1));
      return true;
    }
    return false;
  }

  function onTagKey(e: KeyboardEvent): void {
    if (e.key === "Enter") {
      e.preventDefault();
      const v = tagIn.value.trim();
      tagIn.value = "";
      if (v) addTags(v);
      else tagIn.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      tagIn.value = "";
      tagIn.blur();
    } else return;
    e.stopPropagation();
  }

  function update(item: OrgItem): void {
    current = item;
    renderHead();
    renderMoments();
    deps.onItemChanged(item);
  }

  function setMoments(moments: Moment[], tags?: Tag[]): void {
    if (!current) return;
    const thumb = moments.find((m) => m.is_thumb);
    update({ ...current, moments, thumb_at: thumb ? thumb.t : null, tags: tags || current.tags });
  }

  function load(id: number): void {
    const item = deps.item(id);
    if (!item) return;
    current = item;
    closeEditor();
    renderHead();
    renderMoments();
    progress.style.width = "0%";
    const thumb = item.moments.find((m) => m.is_thumb);
    video.src = streamUrl(item) + (thumb ? "#t=" + thumb.t.toFixed(2) : "");
    void video.play().catch(() => undefined);
  }

  /** M: moment (merged into one within MERGE_WINDOW) + open editor. First moment = thumbnail (server). */
  async function addMoment(): Promise<void> {
    if (!current) return;
    const t = video.currentTime || 0;
    try {
      const r = await api.addMoment(current.id, { t, merge: true });
      setMoments(r.moments, r.tags);
      const extra = !r.merged && r.moment.is_thumb ? " (Thumbnail)" : "";
      hint(r.merged ? "An Moment " + fmtTime(r.moment.t) + " angehängt" : "Moment bei " + fmtTime(t) + extra);
      openEditor(r.moment.id);
    } catch (err) {
      hint("Fehler: " + (err as Error).message);
    }
  }

  async function setThumb(): Promise<void> {
    if (!current) return;
    const t = video.currentTime || 0;
    try {
      const r = await api.setThumbnail(current.id, t);
      setMoments(r.moments);
      hint("Thumbnail bei " + fmtTime(t) + " wird neu erzeugt");
    } catch (err) {
      hint("Fehler: " + (err as Error).message);
    }
  }

  // -- control bar

  function togglePlay(): void {
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  }

  function fsElement(): Element | null {
    return box.ownerDocument.fullscreenElement;
  }

  function toggleFullscreen(): void {
    if (mode === "pip") return;
    if (fsElement()) void box.ownerDocument.exitFullscreen().catch(() => undefined);
    else if (box.requestFullscreen) void box.requestFullscreen().catch(() => undefined);
  }

  function onPlayState(): void {
    const playing = !video.paused;
    playBtn.innerHTML = playing ? icons.pause : icons.play;
    box.classList.toggle("playing", playing);
  }

  function onVolume(): void {
    const muted = video.muted || video.volume === 0;
    muteBtn.innerHTML = muted ? icons.muted : icons.volume;
    volEl.value = String(muted ? 0 : video.volume);
    try {
      localStorage.setItem(VOLUME_KEY, JSON.stringify({ v: video.volume, m: video.muted }));
    } catch {
      /* not remembered */
    }
  }

  function onVolInput(): void {
    const v = Number(volEl.value);
    video.volume = v;
    video.muted = v === 0;
  }

  function onFsChange(): void {
    const on = fsElement() === box;
    box.classList.toggle("fs", on);
    fsBtn.innerHTML = on ? icons.shrink : icons.fullscreen;
    layoutLane();
  }

  function onVideoClick(): void {
    togglePlay();
  }

  function seekTo(clientX: number): void {
    const d = duration();
    if (!d) return;
    const rect = timeline.getBoundingClientRect();
    video.currentTime = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * d;
    onTime();
  }

  function onSeekDown(e: PointerEvent): void {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".org-mark")) return;
    e.preventDefault();
    seeking = e.pointerId;
    timeline.setPointerCapture(e.pointerId);
    timeline.classList.add("seeking");
    seekTo(e.clientX);
  }

  function onSeekMove(e: PointerEvent): void {
    const d = duration();
    if (d) {
      const rect = timeline.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      hoverT.hidden = false;
      hoverT.textContent = fmtTime((x / rect.width) * d);
      hoverT.style.left = x + "px";
    }
    if (seeking === e.pointerId) seekTo(e.clientX);
  }

  function onSeekUp(e: PointerEvent): void {
    if (seeking !== e.pointerId) return;
    seeking = null;
    timeline.classList.remove("seeking");
  }

  function onSeekLeave(): void {
    if (seeking === null) hoverT.hidden = true;
  }

  async function rate(n: number): Promise<void> {
    if (!current) return;
    const rating = n === current.rating ? 0 : n;
    try {
      const r = await api.setRating(current.id, rating);
      update({ ...current, rating: r.item.rating });
    } catch (err) {
      hint("Fehler: " + (err as Error).message);
    }
  }

  function step(delta: number): void {
    if (!current) return;
    const next = neighbour(deps.ids(), current.id, delta);
    if (next >= 0 && next !== current.id) {
      place(next);
      load(next);
    }
  }

  function onBackdrop(e: Event): void {
    if (e.target === root) close();
  }

  function onClick(e: Event): void {
    const t = e.target as HTMLElement;
    const b = t.closest<HTMLElement>("button");
    if (!b) return;
    if (onTagPillClick(b)) return;
    if (b.classList.contains("org-pl-close")) return close();
    if (b.classList.contains("org-pl-mode")) return toggleMode();
    if (b.classList.contains("org-pl-pip")) return void (current && setMode("pip", current.id));
    if (b.classList.contains("org-pl-dock")) return void (current && setMode("inline", current.id));
    if (b.classList.contains("org-pl-prev")) return step(-1);
    if (b.classList.contains("org-pl-next")) return step(1);
    if (b.classList.contains("org-pl-moment")) return void addMoment();
    if (b.classList.contains("org-pl-thumb")) return void setThumb();
    if (b.classList.contains("org-star")) return void rate(Number(b.dataset.star));
    if (b.classList.contains("org-pl-play")) return togglePlay();
    if (b.classList.contains("org-pl-mute")) {
      video.muted = !(video.muted || video.volume === 0);
      if (!video.muted && video.volume === 0) video.volume = 1;
      return;
    }
    if (b.classList.contains("org-pl-fs")) return toggleFullscreen();
    if (b.classList.contains("org-ed-close")) return closeEditor();
    if (b.classList.contains("org-ed-thumb")) {
      const m = editing();
      return void (m && !m.is_thumb && patchEditing({ is_thumb: true }));
    }
    if (b.classList.contains("org-pill-x")) return removeMark(Number(b.dataset.i));
    if (b.classList.contains("org-ed-del")) {
      if (editMid === null) return;
      const mid = editMid;
      closeEditor();
      return void deleteMoment(mid);
    }
    if (b.dataset.t !== undefined) {
      video.currentTime = Number(b.dataset.t);
      onTime();
      return;
    }
    const chip = b.closest<HTMLElement>(".org-chip");
    if (chip) {
      const mid = Number(chip.dataset.mid);
      if (b.classList.contains("org-chip-edit")) return editMid === mid ? closeEditor() : openEditor(mid);
    }
  }

  async function deleteMoment(mid: number): Promise<void> {
    const had = current && current.moments.some((m) => m.id === mid && m.marks && m.marks.length);
    try {
      const r = await api.deleteMoment(mid);
      setMoments(r.moments, r.tags);
      if (had) marksDirty();
    } catch (err) {
      hint("Fehler: " + (err as Error).message);
    }
  }

  function onKey(e: KeyboardEvent): void {
    if (mode === "float" && !floatActive) return;
    const target = e.target as HTMLElement;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    let handled = true;
    if (k === "escape") close();
    else if (k === "m") void addMoment();
    else if (k === "t") void setThumb();
    else if (k === "f") toggleMode();
    else if (k === "n") step(1);
    else if (k === "p") step(-1);
    else if (k === " " || k === "k") togglePlay();
    else if (k === "arrowleft") video.currentTime = Math.max(0, video.currentTime - SEEK_STEP);
    else if (k === "arrowright") video.currentTime = video.currentTime + SEEK_STEP;
    else handled = false;
    if (handled) e.preventDefault();
  }

  function onTime(): void {
    const d = duration();
    const cur = video.currentTime || 0;
    progress.style.width = d ? ((cur / d) * 100).toFixed(2) + "%" : "0%";
    timeEl.textContent = fmtTime(cur) + " / " + fmtTime(d || 0);
    setActiveMoment(current ? activeMoment(current.moments, cur) : null);
  }

  function onMeta(): void {
    if (current && !current.duration) renderMoments();
    else onTime();
  }

  try {
    const saved = JSON.parse(localStorage.getItem(VOLUME_KEY) || "null") as { v: number; m: boolean } | null;
    if (saved && typeof saved.v === "number" && saved.v >= 0 && saved.v <= 1) {
      video.volume = saved.v;
      video.muted = !!saved.m;
    }
  } catch {
    /* default volume */
  }
  volEl.value = String(video.muted ? 0 : video.volume);
  muteBtn.innerHTML = video.muted ? icons.muted : icons.volume;

  root.addEventListener("click", onBackdrop);
  box.addEventListener("click", onClick);
  head.addEventListener("pointerdown", onDragStart);
  resizer.addEventListener("pointerdown", onDragStart);
  for (const el of [head, resizer]) {
    el.addEventListener("pointermove", onDragMove);
    el.addEventListener("pointerup", onDragEnd);
    el.addEventListener("pointercancel", onDragEnd);
  }
  video.addEventListener("timeupdate", onTime);
  video.addEventListener("loadedmetadata", onMeta);
  video.addEventListener("durationchange", onMeta);
  video.addEventListener("play", onPlayState);
  video.addEventListener("pause", onPlayState);
  video.addEventListener("volumechange", onVolume);
  video.addEventListener("click", onVideoClick);
  video.addEventListener("dblclick", toggleFullscreen);
  volEl.addEventListener("input", onVolInput);
  box.addEventListener("fullscreenchange", onFsChange);
  box.addEventListener("pointerover", onOver);
  box.addEventListener("pointerout", onOut);
  timeline.addEventListener("pointerdown", onSeekDown);
  timeline.addEventListener("pointermove", onSeekMove);
  timeline.addEventListener("pointerup", onSeekUp);
  timeline.addEventListener("pointercancel", onSeekUp);
  timeline.addEventListener("pointerleave", onSeekLeave);
  editor.addEventListener("keydown", onEdKey);
  tagIn.addEventListener("keydown", onTagKey);
  momentsEl.addEventListener("scroll", layoutWires);
  edNote.addEventListener("change", onNoteChange);
  if (resizeObs) {
    resizeObs.observe(laneEl);
    resizeObs.observe(box);
  }

  function open(id: number): void {
    if (!isOpen) mode = "float";
    isOpen = true;
    if (mode === "float") setActive(true);
    load(id);
    place(id);
    void loadVocab();
    requestAnimationFrame(() => layoutLane());
  }

  function close(): void {
    if (!isOpen) return;
    isOpen = false;
    if (fsElement() === box) void box.ownerDocument.exitFullscreen().catch(() => undefined);
    closeEditor();
    bindKeys(null);
    bindFloat(false);
    setActive(false);
    leavePip();
    root.hidden = true;
    document.body.classList.remove("org-modal-open");
    video.pause();
    video.removeAttribute("src");
    video.load();
    floatOut();
    root.appendChild(box);
    release();
    current = null;
  }

  return {
    open,
    close,
    isOpen: () => isOpen,
    mode: () => mode,
    keysActive: () => isOpen && mode !== "pip" && (mode !== "float" || floatActive),
    destroy() {
      close();
      if (hintTimer) clearTimeout(hintTimer);
      root.removeEventListener("click", onBackdrop);
      box.removeEventListener("click", onClick);
      head.removeEventListener("pointerdown", onDragStart);
      resizer.removeEventListener("pointerdown", onDragStart);
      for (const el of [head, resizer]) {
        el.removeEventListener("pointermove", onDragMove);
        el.removeEventListener("pointerup", onDragEnd);
        el.removeEventListener("pointercancel", onDragEnd);
      }
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("durationchange", onMeta);
      video.removeEventListener("play", onPlayState);
      video.removeEventListener("pause", onPlayState);
      video.removeEventListener("volumechange", onVolume);
      video.removeEventListener("click", onVideoClick);
      video.removeEventListener("dblclick", toggleFullscreen);
      volEl.removeEventListener("input", onVolInput);
      box.removeEventListener("fullscreenchange", onFsChange);
      box.removeEventListener("pointerover", onOver);
      box.removeEventListener("pointerout", onOut);
      timeline.removeEventListener("pointerdown", onSeekDown);
      timeline.removeEventListener("pointermove", onSeekMove);
      timeline.removeEventListener("pointerup", onSeekUp);
      timeline.removeEventListener("pointercancel", onSeekUp);
      timeline.removeEventListener("pointerleave", onSeekLeave);
      editor.removeEventListener("keydown", onEdKey);
      tagIn.removeEventListener("keydown", onTagKey);
      momentsEl.removeEventListener("scroll", layoutWires);
      edNote.removeEventListener("change", onNoteChange);
      if (resizeObs) resizeObs.disconnect();
      root.remove();
    },
  };
}
