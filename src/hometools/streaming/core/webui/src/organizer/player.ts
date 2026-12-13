/**
 * Organizer player: video + moment timeline, rating, key moments
 * (M = moment, B = best scene, T = thumbnail frame), prev/next, Esc closes.
 * Modes: "float" (default: draggable/resizable in-page window, grid stays
 * usable, keys only while window active), "pip" (Document Picture-in-Picture
 * window, button), "inline" (box in expanded 2x2 card via deps.inlineHost,
 * button), "overlay" (F). Document listeners bound only while needed (rule 14).
 */
import { api, streamUrl, type Moment, type OrgItem } from "./api";
import { esc, fmtTime, markerPct, neighbour, starsHtml, type Icons } from "./format";

export type PlayerMode = "float" | "pip" | "inline" | "overlay";

interface DocPip {
  requestWindow(opts: { width: number; height: number }): Promise<Window>;
}

export const PIP_SIZE = { width: 720, height: 560 };
export const FLOAT_DEFAULT_W = 560;
export const FLOAT_MIN_W = 340;
export const FLOAT_MARGIN = 8;
const FLOAT_KEY = "hometools.organizer.float";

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
    '<div class="org-pl-box" role="dialog" aria-modal="true">' +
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
    '<video class="org-pl-video" controls playsinline preload="metadata"></video>' +
    '<div class="org-pl-timeline"><div class="org-pl-progress"></div><div class="org-pl-marks"></div></div>' +
    '<div class="org-pl-actions">' +
    btn("org-pl-moment", icons.bookmark, "Moment setzen (M)", "<span>Moment</span>") +
    btn("org-pl-best", icons.star, "Beste Szene setzen (B)", "<span>Beste Szene</span>") +
    btn("org-pl-thumb", icons.image, "Aktuelles Bild als Thumbnail (T)", "<span>Thumbnail</span>") +
    '<span class="org-pl-hint"></span>' +
    "</div>" +
    '<div class="org-pl-moments"></div>' +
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
  const momentsEl = q(".org-pl-moments");
  const hintEl = q(".org-pl-hint");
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

  function renderMoments(): void {
    if (!current) return;
    const d = duration();
    marksEl.innerHTML = current.moments
      .map((m) => {
        const pct = markerPct(m.t, d);
        return pct === null
          ? ""
          : '<button type="button" class="org-mark' +
              (m.is_best ? " best" : "") +
              '" data-t="' +
              m.t +
              '" style="left:' +
              pct.toFixed(2) +
              '%" title="' +
              esc(fmtTime(m.t)) +
              '"></button>';
      })
      .join("");
    momentsEl.innerHTML = current.moments
      .map(
        (m) =>
          '<span class="org-chip' +
          (m.is_best ? " best" : "") +
          '" data-mid="' +
          m.id +
          '">' +
          '<button type="button" class="org-chip-t" data-t="' +
          m.t +
          '">' +
          fmtTime(m.t) +
          (m.label ? " " + esc(m.label) : "") +
          "</button>" +
          '<button type="button" class="org-chip-best" title="Als beste Szene">' +
          icons.star +
          "</button>" +
          '<button type="button" class="org-chip-del" title="Löschen">' +
          icons.trash +
          "</button></span>"
      )
      .join("");
  }

  function renderHead(): void {
    if (!current) return;
    titleEl.textContent = current.title;
    titleEl.title = current.rel_path;
    ratingEl.innerHTML = starsHtml(current.rating, icons);
  }

  function update(item: OrgItem): void {
    current = item;
    renderHead();
    renderMoments();
    deps.onItemChanged(item);
  }

  function setMoments(moments: Moment[]): void {
    if (current) update({ ...current, moments });
  }

  function load(id: number): void {
    const item = deps.item(id);
    if (!item) return;
    current = item;
    renderHead();
    renderMoments();
    progress.style.width = "0%";
    const best = item.moments.find((m) => m.is_best);
    video.src = streamUrl(item) + (best ? "#t=" + best.t.toFixed(2) : "");
    void video.play().catch(() => undefined);
  }

  async function addMoment(isBest: boolean): Promise<void> {
    if (!current) return;
    const t = video.currentTime || 0;
    try {
      const r = await api.addMoment(current.id, t, isBest);
      setMoments(r.moments);
      hint((isBest ? "Beste Szene" : "Moment") + " bei " + fmtTime(t));
    } catch (err) {
      hint("Fehler: " + (err as Error).message);
    }
  }

  async function setThumb(): Promise<void> {
    if (!current) return;
    const t = video.currentTime || 0;
    try {
      await api.setThumbnail(current.id, t);
      update({ ...current, thumb_at: t });
      hint(current.moments.some((m) => m.is_best) ? "Gespeichert, beste Szene hat Vorrang" : "Thumbnail wird neu erzeugt");
    } catch (err) {
      hint("Fehler: " + (err as Error).message);
    }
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
    const b = t.closest<HTMLElement>("button, .org-pl-timeline");
    if (!b) return;
    if (b.classList.contains("org-pl-close")) return close();
    if (b.classList.contains("org-pl-mode")) return toggleMode();
    if (b.classList.contains("org-pl-pip")) return void (current && setMode("pip", current.id));
    if (b.classList.contains("org-pl-dock")) return void (current && setMode("inline", current.id));
    if (b.classList.contains("org-pl-prev")) return step(-1);
    if (b.classList.contains("org-pl-next")) return step(1);
    if (b.classList.contains("org-pl-moment")) return void addMoment(false);
    if (b.classList.contains("org-pl-best")) return void addMoment(true);
    if (b.classList.contains("org-pl-thumb")) return void setThumb();
    if (b.classList.contains("org-star")) return void rate(Number(b.dataset.star));
    if (b.dataset.t !== undefined) {
      video.currentTime = Number(b.dataset.t);
      return;
    }
    const chip = b.closest<HTMLElement>(".org-chip");
    if (chip) {
      const mid = Number(chip.dataset.mid);
      const req = b.classList.contains("org-chip-del") ? api.deleteMoment(mid) : api.patchMoment(mid, { is_best: true });
      void req.then((r) => setMoments(r.moments)).catch((err: Error) => hint("Fehler: " + err.message));
      return;
    }
    if (b === timeline) {
      const d = duration();
      if (!d) return;
      const rect = timeline.getBoundingClientRect();
      video.currentTime = Math.max(0, Math.min(1, ((e as MouseEvent).clientX - rect.left) / rect.width)) * d;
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
    else if (k === "m") void addMoment(false);
    else if (k === "b") void addMoment(true);
    else if (k === "t") void setThumb();
    else if (k === "f") toggleMode();
    else if (k === "n") step(1);
    else if (k === "p") step(-1);
    else if (target !== video && (k === " " || k === "k")) {
      if (video.paused) void video.play().catch(() => undefined);
      else video.pause();
    } else if (target !== video && k === "arrowleft") video.currentTime = Math.max(0, video.currentTime - SEEK_STEP);
    else if (target !== video && k === "arrowright") video.currentTime = video.currentTime + SEEK_STEP;
    else handled = false;
    if (handled) e.preventDefault();
  }

  function onTime(): void {
    const d = duration();
    progress.style.width = d ? ((video.currentTime / d) * 100).toFixed(2) + "%" : "0%";
  }

  function onMeta(): void {
    if (current && !current.duration) renderMoments();
  }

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

  function open(id: number): void {
    if (!isOpen) mode = "float";
    isOpen = true;
    if (mode === "float") setActive(true);
    load(id);
    place(id);
  }

  function close(): void {
    if (!isOpen) return;
    isOpen = false;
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
      root.remove();
    },
  };
}
