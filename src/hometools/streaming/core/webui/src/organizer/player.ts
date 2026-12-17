/**
 * Organizer player = composition of core player blocks (webui/src/player):
 * seekbar + sprite scrub preview, control bar (intro-skip toggle), moment
 * lane (bubbles, span bars, hover lollipop pins), moment editor (opens on
 * new moment), intro auto-skip. Organizer-only: head (prev/next, rating,
 * modes), tag row, float/pip/inline/overlay placement.
 * Keys M = moment + editor, T = thumbnail frame, prev/next, Esc closes.
 * Modes: "float" (default: draggable/resizable in-page window, grid stays
 * usable, keys only while window active), "pip" (Document Picture-in-Picture
 * window, button), "inline" (box in expanded 2x2 card via deps.inlineHost,
 * button), "overlay" (F). Document listeners bound only while needed (rule 14).
 */
import { api, streamUrl, type Moment, type MomentPatch, type OrgItem } from "./api";
import { pctToStars, tagPillHtml, type Tag } from "../tags";
import { esc, fmtTime, neighbour, parseMarks, starsHtml, type Icons } from "./format";
import { createSeekbar, seekbarHtml } from "../player/seekbar";
import { bufferedSpans } from "../player/buffered";
import { createScrubPreview, scrubHtml } from "../player/scrubPreview";
import { controlsHtml, createControls } from "../player/controls";
import { createMomentLane, LANE_NO_SEEK } from "../player/moments/lane";
import { createMomentEditor, editorHtml } from "../player/moments/editor";
import { createIntroSkip } from "../player/introSkip";
import { introOf, markNames, rankByMark, spanLen } from "../player/moments/model";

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
/** Sprite not ready (404 -> job queued): retry interval/count. */
export const SPRITE_RETRY_MS = 5000;
export const SPRITE_RETRIES = 24;
// lane constants live in core (re-export for callers/tests)
export { LANE_ROW_H, LANE_STEM, LANE_ROWS } from "../player/moments/lane";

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
    '<div class="org-pl-lane ht-mom-lane"></div>' +
    '<div class="org-pl-timeline">' +
    seekbarHtml() +
    scrubHtml() +
    "</div>" +
    '<div class="org-pl-momrow">' +
    btn("org-pl-moment", icons.bookmark, "Moment setzen (M) - erster Moment wird Thumbnail", "<span>Moment</span>") +
    '<select class="org-pl-momfocus" aria-label="Szenen nach Marke" title="Szenen einer Marke nach Bewertung ordnen" hidden></select>' +
    '<div class="org-pl-moments"></div></div>' +
    "</div>" +
    controlsHtml(icons, { introSkip: true }) +
    editorHtml(icons, { thumb: true, intro: true }, "org-marks-dl") +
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
  const laneEl = q(".org-pl-lane");
  const momentsEl = q(".org-pl-moments");
  const focusSel = q<HTMLSelectElement>(".org-pl-momfocus");
  const tagPills = q(".org-pl-tagpills");
  const tagIn = q<HTMLInputElement>(".org-pl-tagin");
  const tagDl = q("#org-tags-dl");
  // lane width -> relayout bubbles; box height (editor/chips) -> keep float window inside viewport
  const resizeObs = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onBoxResize) : null;
  let current: OrgItem | null = null;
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
    if (controls.fsBtn) controls.fsBtn.hidden = mode === "pip";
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
  const moments = (): Moment[] => (current ? current.moments : []);
  // focused mark: lane/chips show only its scenes, best rated first
  let focusMark: string | null = null;
  const shown = (): Moment[] => (focusMark ? rankByMark(moments(), focusMark) : moments());

  function seek(t: number): void {
    video.currentTime = Math.max(0, t);
    onTime();
  }

  // -- core player blocks

  const controls = createControls(q(".ht-pl-ctrl"), { media: video, icons, duration, volumeKey: VOLUME_KEY, onFullscreen: toggleFullscreen });
  const hint = (text: string) => controls.hint(text);
  const seekbar = createSeekbar(timeline, { duration, onSeek: seek, onHover: onSeekHover, onLeave: () => scrub.hide(), ignore: LANE_NO_SEEK });
  const scrub = createScrubPreview(timeline);
  const actions = { patch: patchMoment, remove: deleteMoment, seek, rateMark };
  const lane = createMomentLane<Moment>(
    { scope: box, track: timeline, marks: seekbar.marks, lane: laneEl, chips: momentsEl },
    {
      icons,
      actions,
      duration,
      timeAt: (x) => seekbar.timeAt(x),
      editing: () => editor.editing(),
      onEdit: (id) => (editor.editing() === id ? editor.close() : editor.open(id)),
      onPinMove,
      focus: () => focusMark,
    }
  );
  const editor = createMomentEditor<Moment>(q(".ht-mom-ed"), {
    icons,
    actions,
    moment: (id) => moments().find((m) => m.id === id) || null,
    now: () => video.currentTime || 0,
    focusBack: () => box.focus(),
    onState: () => {
      lane.render(shown());
      lane.setTime(video.currentTime || 0);
    },
  });
  const introSkip = createIntroSkip({
    media: video,
    intro: () => introOf(moments()),
    button: controls.introBtn,
    onSkip: (to) => hint("Intro übersprungen (bis " + fmtTime(to) + ")"),
  });

  /** Seekbar hover: sprite frame + time; not over marks/pill (pill shows moment). */
  function onSeekHover(t: number, x: number, w: number, target: HTMLElement): void {
    if (lane.owns(target)) return scrub.hide();
    scrub.show(t, x, w);
  }

  /** Pin drag: preview frame at pin + seek video there (null = drag end). */
  function onPinMove(t: number | null): void {
    if (t === null) return scrub.hide();
    const d = duration();
    const w = timeline.clientWidth;
    if (!d || !w) return;
    scrub.show(t, (t / d) * w, w);
    seek(t);
  }

  // -- scrub sprites (generated by job queue; 404 until done -> retry)

  let spriteSeq = 0;
  let spriteTimer: ReturnType<typeof setTimeout> | null = null;

  function stopSprites(): void {
    spriteSeq++;
    if (spriteTimer) clearTimeout(spriteTimer);
    spriteTimer = null;
    scrub.setSource(null);
  }

  function loadSprites(id: number, tries = 0): void {
    if (tries === 0) stopSprites();
    const seq = spriteSeq;
    api
      .sprites(id)
      .then((s) => {
        if (seq === spriteSeq) scrub.setSource({ meta: s, url: s.url });
      })
      .catch(() => {
        if (seq !== spriteSeq || tries + 1 >= SPRITE_RETRIES) return;
        spriteTimer = setTimeout(() => loadSprites(id, tries + 1), SPRITE_RETRY_MS);
      });
  }

  function renderFocus(): void {
    const names = markNames(moments());
    if (focusMark && !names.some((n) => n.toLowerCase() === (focusMark as string).toLowerCase())) focusMark = null;
    focusSel.hidden = !names.length;
    focusSel.innerHTML =
      '<option value="">Alle Szenen</option>' +
      names.map((n) => '<option value="' + esc(n) + '"' + (focusMark && n.toLowerCase() === focusMark.toLowerCase() ? " selected" : "") + ">" + esc(n) + "</option>").join("");
  }

  function onFocusChange(): void {
    focusMark = focusSel.value || null;
    renderMoments();
  }

  function renderMoments(): void {
    if (!current) return;
    renderFocus();
    lane.render(shown());
    onTime();
    editor.render();
  }

  function layoutLane(): void {
    lane.layout();
  }

  function onBoxResize(): void {
    layoutLane();
    if (mode === "float" && floatRect && !drag && isOpen) applyFloat(floatRect);
  }

  async function patchMoment(id: number, patch: MomentPatch): Promise<void> {
    try {
      const r = await api.patchMoment(id, patch);
      setMoments(r.moments, r.tags);
      if (patch.marks) marksDirty();
      if (patch.is_intro && !spanLen(r.moment)) hint("Intro ohne Länge: rechten Pin ziehen oder 'Ende hier'");
    } catch (err) {
      hint("Fehler: " + (err as Error).message);
      renderMoments(); // drop pin preview
    }
  }

  async function rateMark(id: number, name: string, stars: number | null): Promise<void> {
    try {
      const r = await api.rateMark(id, name, stars);
      setMoments(r.moments, r.tags);
      marksDirty();
    } catch (err) {
      hint("Fehler: " + (err as Error).message);
    }
  }

  let vocabSeq = 0;
  async function loadVocab(): Promise<void> {
    const seq = ++vocabSeq;
    try {
      const [marks, tags] = await Promise.all([api.marks(), api.tags()]);
      if (seq !== vocabSeq) return;
      editor.setVocab(marks.map((v) => v.name));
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
    tagPills.innerHTML = tags.map((t) => tagPillHtml(t, icons, { rate: true, remove: t.source === "manual" })).join("");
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
    const tag = (current.tags || []).find((t) => t.kind === kind && t.name === name);
    const own = tag ? tag.rating : null;
    if (b.classList.contains("tag-star")) {
      const star = Number(b.dataset.star);
      // same star again = reset to default
      void tagCall(api.rateTag(current.id, kind, name, own !== null && pctToStars(own) === star ? null : star));
      return true;
    }
    if (b.classList.contains("tag-ban")) {
      void tagCall(api.rateTag(current.id, kind, name, own === 0 ? null : 0));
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
    editor.close();
    lane.openChip(null);
    lane.hidePill();
    scrub.hide();
    renderHead();
    renderMoments();
    seekbar.setBuffered(null);
    seekbar.setProgress(0);
    introSkip.reset();
    loadSprites(id);
    const thumb = item.moments.find((m) => m.is_thumb);
    video.src = streamUrl(item) + (thumb ? "#t=" + thumb.t.toFixed(2) : "");
    void video.play().catch(() => undefined);
  }

  /** M: moment (merged into one within MERGE_WINDOW) + editor opens (marks, length, intro). First moment = thumbnail (server). */
  async function addMoment(): Promise<void> {
    if (!current) return;
    const t = video.currentTime || 0;
    try {
      const r = await api.addMoment(current.id, { t, merge: true });
      setMoments(r.moments, r.tags);
      const extra = !r.merged && r.moment.is_thumb ? " (Thumbnail)" : "";
      hint(r.merged ? "An Moment " + fmtTime(r.moment.t) + " angehängt" : "Moment bei " + fmtTime(t) + extra);
      editor.open(r.moment.id);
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

  // -- control bar (core) + fullscreen

  function fsElement(): Element | null {
    return box.ownerDocument.fullscreenElement;
  }

  function toggleFullscreen(): void {
    if (mode === "pip") return;
    if (fsElement()) void box.ownerDocument.exitFullscreen().catch(() => undefined);
    else if (box.requestFullscreen) void box.requestFullscreen().catch(() => undefined);
  }

  function onFsChange(): void {
    const on = fsElement() === box;
    box.classList.toggle("fs", on);
    controls.setFullscreen(on);
    layoutLane();
  }

  function onVideoClick(): void {
    controls.togglePlay();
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

  // head/tag/moment buttons; seek/controls/lane/editor clicks handled by core blocks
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
    if (b.classList.contains("org-star")) return void rate(Number(b.dataset.star));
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
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    let handled = true;
    if (k === "escape") close();
    else if (k === "m") void addMoment();
    else if (k === "t") void setThumb();
    else if (k === "f") toggleMode();
    else if (k === "n") step(1);
    else if (k === "p") step(-1);
    else if (k === " " || k === "k") controls.togglePlay();
    else if (k === "arrowleft") seek(video.currentTime - SEEK_STEP);
    else if (k === "arrowright") seek(video.currentTime + SEEK_STEP);
    else handled = false;
    if (handled) e.preventDefault();
  }

  function onTime(): void {
    const cur = video.currentTime || 0;
    seekbar.setProgress(cur);
    controls.setTime(cur);
    lane.setTime(cur);
  }

  function onBuffer(): void {
    const d = duration();
    seekbar.setBuffered(d ? bufferedSpans(video.buffered, d) : null);
  }

  function onMeta(): void {
    if (current && !current.duration) renderMoments();
    else onTime();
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
  video.addEventListener("progress", onBuffer);
  video.addEventListener("emptied", onBuffer);
  video.addEventListener("loadedmetadata", onMeta);
  video.addEventListener("durationchange", onMeta);
  video.addEventListener("click", onVideoClick);
  video.addEventListener("dblclick", toggleFullscreen);
  box.addEventListener("fullscreenchange", onFsChange);
  tagIn.addEventListener("keydown", onTagKey);
  focusSel.addEventListener("change", onFocusChange);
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
    editor.close();
    lane.hidePill();
    scrub.hide();
    stopSprites();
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
      video.removeEventListener("progress", onBuffer);
      video.removeEventListener("emptied", onBuffer);
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("durationchange", onMeta);
      video.removeEventListener("click", onVideoClick);
      video.removeEventListener("dblclick", toggleFullscreen);
      box.removeEventListener("fullscreenchange", onFsChange);
      tagIn.removeEventListener("keydown", onTagKey);
      focusSel.removeEventListener("change", onFocusChange);
      introSkip.destroy();
      editor.destroy();
      lane.destroy();
      seekbar.destroy();
      scrub.destroy();
      controls.destroy();
      if (resizeObs) resizeObs.disconnect();
      root.remove();
    },
  };
}
