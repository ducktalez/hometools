/**
 * Organizer player: video + moment timeline, rating, key moments
 * (M = moment, B = best scene, T = thumbnail frame), prev/next, Esc closes.
 * Modes: "pip" (default if Document Picture-in-Picture available: box moved
 * into PiP window, grid stays usable), "inline" (fallback: box in expanded 2x2
 * card via deps.inlineHost), "overlay" (F). Keydown bound to the document
 * that shows the box, only while open (rule 14).
 */
import { api, streamUrl, type Moment, type OrgItem } from "./api";
import { esc, fmtTime, markerPct, neighbour, starsHtml, type Icons } from "./format";

export type PlayerMode = "pip" | "inline" | "overlay";

interface DocPip {
  requestWindow(opts: { width: number; height: number }): Promise<Window>;
}

export const PIP_SIZE = { width: 720, height: 560 };

export function pipApi(w: Window = window): DocPip | null {
  return (w as unknown as { documentPictureInPicture?: DocPip }).documentPictureInPicture || null;
}

export function defaultMode(hasPip: boolean): PlayerMode {
  return hasPip ? "pip" : "inline";
}

/** F / mode button target: inline <-> overlay, pip -> inline. */
export function nextMode(mode: PlayerMode): PlayerMode {
  return mode === "inline" ? "overlay" : "inline";
}

export function modeButton(mode: PlayerMode): { icon: "fullscreen" | "shrink"; label: string } {
  if (mode === "inline") return { icon: "fullscreen", label: "Großansicht (F)" };
  return { icon: "shrink", label: mode === "pip" ? "In Seite anzeigen (F)" : "In Karte anzeigen (F)" };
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
    btn("org-pl-pip", icons.pip, "Bild-im-Bild") +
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
  let mode: PlayerMode = "inline";
  let hostId: number | null = null;
  let pipWin: Window | null = null;
  let keyDoc: Document | null = null;

  function bindKeys(doc: Document | null): void {
    if (keyDoc === doc) return;
    if (keyDoc) keyDoc.removeEventListener("keydown", onKey);
    keyDoc = doc;
    if (doc) doc.addEventListener("keydown", onKey);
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

  /** Put box where *mode* wants it for item *id*; inline falls back to overlay if card can't host. */
  function place(id: number): void {
    if (mode !== "pip") leavePip();
    if (mode === "inline" && hostId !== id) {
      const host = deps.inlineHost(id);
      if (host) {
        host.appendChild(box);
        hostId = id;
      } else mode = "overlay";
    }
    if (mode !== "inline") release();
    if (mode === "overlay" && box.parentElement !== root) root.appendChild(box);
    if (mode === "pip" && pipWin && box.ownerDocument !== pipWin.document) pipWin.document.body.appendChild(box);
    root.hidden = mode !== "overlay";
    document.body.classList.toggle("org-modal-open", mode === "overlay");
    box.classList.toggle("inline", mode === "inline");
    box.classList.toggle("pip", mode === "pip");
    bindKeys(mode === "pip" && pipWin ? pipWin.document : document);
    const mb = modeButton(mode);
    modeBtn.innerHTML = icons[mb.icon];
    modeBtn.title = mb.label;
    modeBtn.setAttribute("aria-label", mb.label);
    pipBtn.hidden = mode === "pip" || !pipApi();
  }

  async function setMode(next: PlayerMode, id: number): Promise<void> {
    if (next === "pip" && !(await enterPip())) next = "inline";
    if (!isOpen) {
      if (pipWin) leavePip();
      return;
    }
    mode = next;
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
  video.addEventListener("timeupdate", onTime);
  video.addEventListener("loadedmetadata", onMeta);

  function open(id: number): void {
    const first = !isOpen;
    isOpen = true;
    if (first) mode = defaultMode(!!pipApi());
    load(id);
    if (first && mode === "pip") void setMode("pip", id);
    else place(id);
  }

  function close(): void {
    if (!isOpen) return;
    isOpen = false;
    bindKeys(null);
    leavePip();
    root.hidden = true;
    document.body.classList.remove("org-modal-open");
    video.pause();
    video.removeAttribute("src");
    video.load();
    root.appendChild(box);
    release();
    current = null;
  }

  return {
    open,
    close,
    isOpen: () => isOpen,
    mode: () => mode,
    destroy() {
      close();
      if (hintTimer) clearTimeout(hintTimer);
      root.removeEventListener("click", onBackdrop);
      box.removeEventListener("click", onClick);
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("loadedmetadata", onMeta);
      root.remove();
    },
  };
}
