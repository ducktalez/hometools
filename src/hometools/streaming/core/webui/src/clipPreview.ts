/**
 * Hover preview clips: plays a short muted MP4 (stitched segments) over a
 * thumbnail. Mouse X jumps to the matching segment; segment ticks on top.
 * Click/drag on ticks selects segments: clip pins (keeps looping after mouse
 * leave) and plays only the selected segments. Double-click on ticks
 * selects all (or clears all if all selected). Optional `tickAction`: hover a
 * tick briefly, bubble opens below with one action for that frame (clip
 * freezes on it). Space pins the whole clip,
 * Esc unpins all. Generic: callers pass selector, key extractor, meta loader.
 */

export interface ClipMeta {
  url: string;
  seg_len: number;
  starts: number[];
  count: number;
}

export interface ClipPreviewOptions {
  selector: string;
  keyOf: (el: HTMLElement) => string;
  load: (key: string) => Promise<ClipMeta | null>;
  scrub?: boolean;
  /** Space/Esc shortcuts only while this returns true (e.g. no modal open). */
  keysEnabled?: () => boolean;
  /** Hover on a tick (after delay): bubble with one action for that frame. Clip freezes on the frame. */
  tickAction?: TickAction;
}

export interface TickAction {
  /** Button inner HTML for source time *t* (seconds). */
  html: (t: number) => string;
  /** Hover hint + aria-label of the button. */
  label?: string;
  /** Resolves to feedback text; rejection shows "Fehler". */
  run: (key: string, t: number) => Promise<string>;
  doneIcon?: string;
}

export const CLIP_HOVER_DELAY_MS = 250;
export const TICK_BUBBLE_DELAY_MS = 350;
export const TICK_FEEDBACK_MS = 1400;
export const MAX_PINS = 6;

export function validClipMeta(d: unknown): d is ClipMeta {
  if (!d || typeof d !== "object") return false;
  const m = d as Record<string, unknown>;
  return (
    typeof m.url === "string" &&
    typeof m.seg_len === "number" &&
    m.seg_len > 0 &&
    Array.isArray(m.starts) &&
    m.starts.length > 0 &&
    typeof m.count === "number" &&
    m.count === m.starts.length
  );
}

/** Segment index for mouse offset *x* in a box of *width* (clamped). */
export function segmentAt(x: number, width: number, count: number): number {
  if (width <= 0 || count <= 1) return 0;
  return Math.max(0, Math.min(count - 1, Math.floor((x / width) * count)));
}

/** Segment index playing at clip time *t*. */
export function segmentOfTime(t: number, segLen: number, count: number): number {
  if (segLen <= 0) return 0;
  return Math.max(0, Math.min(count - 1, Math.floor(t / segLen + 1e-6)));
}

export function segTicksHtml(count: number): string {
  let html = '<div class="clip-segs">';
  for (let i = 0; i < count; i++) html += "<span></span>";
  return html + "</div>";
}

/** Toggle *key* in pin order; returns [new order, evicted keys] (oldest out beyond *max*). */
export function togglePinOrder(order: string[], key: string, max: number = MAX_PINS): [string[], string[]] {
  if (order.includes(key)) return [order.filter((k) => k !== key), []];
  const next = [...order, key];
  const evicted = next.length > max ? next.splice(0, next.length - max) : [];
  return [next, evicted];
}

/** Drag-paint: *base* with segments between *from* and *to* added (or removed). */
export function paintRange(base: ReadonlySet<number>, from: number, to: number, add: boolean): Set<number> {
  const out = new Set(base);
  for (let i = Math.min(from, to); i <= Math.max(from, to); i++) {
    if (add) out.add(i);
    else out.delete(i);
  }
  return out;
}

/** Double-click: all segments selected → none, else all. */
export function toggleAll(sel: ReadonlySet<number>, count: number): Set<number> {
  if (sel.size >= count) return new Set();
  return new Set(Array.from({ length: count }, (_, i) => i));
}

/** Frame shown for segment *seg*: middle of the segment. Returns [clip time, source time]. */
export function segmentFrame(meta: Pick<ClipMeta, "seg_len" | "starts">, seg: number): [number, number] {
  const half = meta.seg_len / 2;
  return [seg * meta.seg_len + half, (meta.starts[seg] ?? 0) + half];
}

/** Bubble x (px, center) under tick *seg*, clamped so a *bubbleW* bubble stays inside *boxW*. */
export function bubbleLeft(barLeft: number, barW: number, count: number, seg: number, bubbleW: number, boxW: number): number {
  const center = barLeft + ((seg + 0.5) / Math.max(1, count)) * barW;
  const half = bubbleW / 2;
  if (boxW <= bubbleW) return boxW / 2;
  return Math.max(half + 4, Math.min(boxW - half - 4, center));
}

/** Segment to play when *cur* is playing: *cur* if allowed, else next selected (wrapping). */
export function nextSelected(sel: ReadonlySet<number>, cur: number, count: number): number {
  if (!sel.size || sel.has(cur)) return cur;
  for (let k = 1; k <= count; k++) {
    const i = (cur + k) % count;
    if (sel.has(i)) return i;
  }
  return cur;
}

const metaCache = new Map<string, Promise<ClipMeta | null>>();

/** Drop cached meta (after regeneration). No key = all. */
export function invalidateClip(key?: string): void {
  if (key === undefined) metaCache.clear();
  else metaCache.delete(key);
}

interface Inst {
  key: string;
  wrap: HTMLElement;
  box: HTMLElement;
  video: HTMLVideoElement;
  bar: HTMLElement;
  ticks: HTMLElement[];
  meta: ClipMeta;
  mouseSeg: number;
  sel: Set<number>;
  frozen: boolean;
}

interface Bubble {
  inst: Inst;
  seg: number;
  el: HTMLElement;
  busy: boolean;
}

interface Drag {
  inst: Inst;
  base: Set<number>;
  from: number;
  add: boolean;
}

let _cleanup: (() => void) | null = null;
let _syncPins: (() => void) | null = null;

export function destroyClipPreview(): void {
  if (_cleanup) {
    _cleanup();
    _cleanup = null;
  }
  _syncPins = null;
}

/** Re-attach pinned clips after the cards were re-rendered; drops pins whose card is gone. */
export function syncClipPins(): void {
  if (_syncPins) _syncPins();
}

export function installClipPreview(opts: ClipPreviewOptions): void {
  destroyClipPreview();
  if (typeof window === "undefined" || !window.matchMedia || !window.matchMedia("(hover: hover)").matches) return;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: HTMLElement | null = null;
  let hovered: HTMLElement | null = null;
  let drag: Drag | null = null;
  let raf = 0;
  const insts = new Map<string, Inst>();
  let pins: string[] = [];
  let bubble: Bubble | null = null;
  let bubbleTimer: ReturnType<typeof setTimeout> | null = null;
  let bubbleWant: { inst: Inst; seg: number } | null = null;
  const io =
    typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((entries) => {
          for (const e of entries) {
            const inst = insts.get(opts.keyOf(e.target as HTMLElement));
            if (!inst || inst.wrap !== e.target) continue;
            if (e.isIntersecting) void inst.video.play().catch(() => undefined);
            else inst.video.pause();
          }
        })
      : null;

  const loadMeta = (key: string): Promise<ClipMeta | null> => {
    let p = metaCache.get(key);
    if (!p) {
      p = opts.load(key).catch(() => null);
      metaCache.set(key, p);
      // Not generated yet: allow retry on next hover.
      void p.then((m) => {
        if (!m && metaCache.get(key) === p) metaCache.delete(key);
      });
    }
    return p;
  };

  const markSeg = (inst: Inst, seg: number) => {
    inst.ticks.forEach((t, i) => t.classList.toggle("on", i === seg));
  };

  const renderSel = (inst: Inst) => {
    inst.box.classList.toggle("has-sel", inst.sel.size > 0);
    inst.ticks.forEach((t, i) => t.classList.toggle("sel", inst.sel.has(i)));
  };

  // Jump over unselected segments (rAF: at most ~1 frame bleed at 25 fps).
  const tick = () => {
    raf = 0;
    let any = false;
    insts.forEach((inst) => {
      if (!inst.sel.size) return;
      any = true;
      if (inst.frozen) return;
      const v = inst.video;
      const cur = segmentOfTime(v.currentTime, inst.meta.seg_len, inst.meta.count);
      const want = nextSelected(inst.sel, cur, inst.meta.count);
      if (want !== cur) v.currentTime = want * inst.meta.seg_len;
    });
    if (any) raf = requestAnimationFrame(tick);
  };
  const ensureLoop = () => {
    if (!raf) raf = requestAnimationFrame(tick);
  };

  const remove = (key: string) => {
    const inst = insts.get(key);
    if (!inst) return;
    insts.delete(key);
    if (drag && drag.inst === inst) drag = null;
    if (bubble && bubble.inst === inst) hideBubble(true);
    io?.unobserve(inst.wrap);
    inst.wrap.classList.remove("clip-pinned");
    inst.video.pause();
    inst.video.removeAttribute("src");
    inst.video.load(); // release the connection
    inst.box.remove();
  };

  const cancelPending = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pending = null;
  };

  const show = (wrap: HTMLElement, key: string, meta: ClipMeta): Inst => {
    const box = document.createElement("div");
    box.className = "hover-preview clip-preview";
    const video = document.createElement("video");
    video.muted = true;
    video.defaultMuted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = "auto";
    video.setAttribute("muted", "");
    video.setAttribute("playsinline", "");
    video.src = meta.url;
    box.appendChild(video);
    box.insertAdjacentHTML("beforeend", segTicksHtml(meta.count));
    const bar = box.querySelector<HTMLElement>(".clip-segs") as HTMLElement;
    const ticks = Array.from(bar.querySelectorAll<HTMLElement>("span"));
    const inst: Inst = { key, wrap, box, video, bar, ticks, meta, mouseSeg: -1, sel: new Set(), frozen: false };
    insts.set(key, inst);
    video.addEventListener("playing", () => box.classList.add("ready"));
    video.addEventListener("timeupdate", () => markSeg(inst, segmentOfTime(video.currentTime, meta.seg_len, meta.count)));
    wrap.appendChild(box);
    markSeg(inst, 0);
    void video.play().catch(() => undefined);
    return inst;
  };

  const setPinned = (inst: Inst, on: boolean) => {
    const isPinned = pins.includes(inst.key);
    if (on === isPinned) return;
    const [next, evicted] = togglePinOrder(pins, inst.key);
    pins = next;
    evicted.forEach(remove);
    inst.wrap.classList.toggle("clip-pinned", on);
    if (on) io?.observe(inst.wrap);
    else {
      io?.unobserve(inst.wrap);
      inst.sel.clear();
      renderSel(inst);
      if (hovered !== inst.wrap) remove(inst.key);
      else void inst.video.play().catch(() => undefined);
    }
  };

  const setSelection = (inst: Inst, sel: Set<number>) => {
    inst.sel = sel;
    renderSel(inst);
    if (sel.size) {
      setPinned(inst, true);
      ensureLoop();
    }
  };

  // -- tick bubble -------------------------------------------------------------

  function cancelBubbleTimer(): void {
    if (bubbleTimer) clearTimeout(bubbleTimer);
    bubbleTimer = null;
    bubbleWant = null;
  }

  function hideBubble(force = false): void {
    if (!bubble || (bubble.busy && !force)) return;
    const { inst, el } = bubble;
    bubble = null;
    el.remove();
    inst.ticks.forEach((t) => t.classList.remove("peek"));
    if (!inst.frozen) return;
    inst.frozen = false;
    if (insts.get(inst.key) === inst) void inst.video.play().catch(() => undefined);
  }

  function placeBubble(b: Bubble): void {
    const { inst, el, seg } = b;
    const boxR = inst.box.getBoundingClientRect();
    const barR = inst.bar.getBoundingClientRect();
    const left = bubbleLeft(barR.left - boxR.left, barR.width, inst.meta.count, seg, el.offsetWidth, boxR.width);
    const tickX = barR.left - boxR.left + ((seg + 0.5) / inst.meta.count) * barR.width;
    el.style.left = left + "px";
    el.style.setProperty("--caret", tickX - left + "px");
  }

  function showBubble(inst: Inst, seg: number): void {
    const action = opts.tickAction;
    if (!action) return;
    if (bubble && bubble.inst !== inst) hideBubble(true);
    const [clipT, srcT] = segmentFrame(inst.meta, seg);
    if (!bubble) {
      const el = document.createElement("div");
      el.className = "clip-bubble";
      inst.box.appendChild(el);
      bubble = { inst, seg, el, busy: false };
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        e.preventDefault();
        const b = bubble;
        if (!b || b.busy || !(e.target as HTMLElement).closest("button")) return;
        b.busy = true;
        b.el.classList.add("busy");
        const t = segmentFrame(b.inst.meta, b.seg)[1];
        const done = (text: string, ok: boolean) => {
          if (bubble !== b) return;
          b.el.classList.remove("busy");
          b.el.classList.add(ok ? "done" : "fail");
          b.el.innerHTML = '<span class="clip-bubble-msg">' + (ok ? action.doneIcon || "" : "") + "<span></span></span>";
          (b.el.querySelector(".clip-bubble-msg span") as HTMLElement).textContent = text;
          placeBubble(b);
          setTimeout(() => {
            if (bubble !== b) return;
            b.busy = false;
            hideBubble();
          }, TICK_FEEDBACK_MS);
        };
        action.run(b.inst.key, t).then(
          (text) => done(text, true),
          () => done("Fehler", false),
        );
      });
    } else {
      bubble.seg = seg;
    }
    const b = bubble as Bubble;
    b.el.className = "clip-bubble";
    const lbl = action.label ? action.label.replace(/&/g, "&amp;").replace(/"/g, "&quot;") : "";
    b.el.innerHTML =
      '<button type="button" class="clip-bubble-btn"' +
      (lbl ? ' aria-label="' + lbl + '" data-tip="' + lbl + '"' : "") +
      ">" +
      action.html(srcT) +
      "</button>";
    inst.ticks.forEach((t, i) => t.classList.toggle("peek", i === seg));
    placeBubble(b);
    inst.frozen = true;
    inst.video.pause();
    inst.video.currentTime = clipT;
    markSeg(inst, seg);
  }

  function trackTick(target: Node | null, clientX: number): void {
    if (!opts.tickAction) return;
    if (bubble && bubble.el.contains(target)) {
      cancelBubbleTimer();
      return;
    }
    const inst = target ? [...insts.values()].find((i) => i.bar.contains(target)) : undefined;
    if (!inst) {
      cancelBubbleTimer();
      hideBubble();
      return;
    }
    const seg = barSeg(inst, clientX);
    if (bubble && bubble.busy) return;
    if (bubble && bubble.inst === inst) {
      if (bubble.seg !== seg) showBubble(inst, seg); // already open: follow instantly
      return;
    }
    if (bubbleWant && bubbleWant.inst === inst && bubbleWant.seg === seg) return;
    cancelBubbleTimer();
    bubbleWant = { inst, seg };
    bubbleTimer = setTimeout(() => {
      const want = bubbleWant;
      bubbleTimer = null;
      bubbleWant = null;
      if (want && !drag && insts.get(want.inst.key) === want.inst) showBubble(want.inst, want.seg);
    }, TICK_BUBBLE_DELAY_MS);
  }

  function onOver(e: Event): void {
    const wrap = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(opts.selector);
    if (!wrap || wrap === hovered) return;
    hovered = wrap;
    const key = opts.keyOf(wrap);
    if (insts.has(key)) return;
    cancelPending();
    pending = wrap;
    timer = setTimeout(() => {
      timer = null;
      void loadMeta(key).then((meta) => {
        if (pending !== wrap || !meta || !wrap.isConnected || insts.has(key)) return;
        pending = null;
        show(wrap, key, meta);
      });
    }, CLIP_HOVER_DELAY_MS);
  }

  function onOut(e: Event): void {
    const wrap = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(opts.selector);
    if (!wrap) return;
    const to = (e as MouseEvent).relatedTarget as Node | null;
    if (to && wrap.contains(to)) return;
    if (wrap === hovered) hovered = null;
    if (wrap === pending) cancelPending();
    const key = opts.keyOf(wrap);
    if (!pins.includes(key)) remove(key);
  }

  const barSeg = (inst: Inst, clientX: number) => {
    const r = inst.bar.getBoundingClientRect();
    return segmentAt(clientX - r.left, r.width, inst.meta.count);
  };

  function onDown(e: Event): void {
    const me = e as MouseEvent;
    if (me.button !== 0) return;
    const bar = (me.target as HTMLElement | null)?.closest?.<HTMLElement>(".clip-segs");
    if (!bar) return;
    const inst = [...insts.values()].find((i) => i.bar === bar);
    if (!inst) return;
    me.preventDefault(); // no text selection while dragging
    cancelBubbleTimer();
    hideBubble(true);
    const seg = barSeg(inst, me.clientX);
    const base = new Set(inst.sel);
    drag = { inst, base, from: seg, add: !base.has(seg) };
    applyDrag(seg);
  }

  const applyDrag = (seg: number) => {
    if (!drag) return;
    const { inst } = drag;
    const next = paintRange(drag.base, drag.from, seg, drag.add);
    if (next.size) setSelection(inst, next);
    else setPinned(inst, false); // last segment deselected: back to plain hover
  };

  function onUp(): void {
    drag = null;
  }

  // Preceding two mousedowns toggled the segment twice (net no change).
  function onDbl(e: Event): void {
    const bar = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(".clip-segs");
    if (!bar) return;
    const inst = [...insts.values()].find((i) => i.bar === bar);
    if (!inst) return;
    e.preventDefault();
    drag = null;
    const next = toggleAll(inst.sel, inst.meta.count);
    if (next.size) setSelection(inst, next);
    else setPinned(inst, false);
  }

  function onMove(e: Event): void {
    const me = e as MouseEvent;
    if (drag) {
      if (me.buttons & 1) applyDrag(barSeg(drag.inst, me.clientX));
      else drag = null;
      return;
    }
    trackTick(me.target as Node | null, me.clientX);
    if (!opts.scrub || !hovered) return;
    const inst = insts.get(opts.keyOf(hovered));
    if (!inst || inst.wrap !== hovered) return;
    if (!hovered.contains(me.target as Node) || inst.bar.contains(me.target as Node)) return;
    const rect = hovered.getBoundingClientRect();
    const seg = segmentAt(me.clientX - rect.left, rect.width, inst.meta.count);
    if (seg === inst.mouseSeg) return;
    inst.mouseSeg = seg;
    if (inst.sel.size && !inst.sel.has(seg)) return; // scrub stays inside selection
    markSeg(inst, seg);
    inst.video.currentTime = seg * inst.meta.seg_len;
    if (inst.video.paused) void inst.video.play().catch(() => undefined);
  }

  function onKey(e: Event): void {
    const ke = e as KeyboardEvent;
    if (ke.ctrlKey || ke.metaKey || ke.altKey) return;
    if (opts.keysEnabled && !opts.keysEnabled()) return;
    const tag = (ke.target as HTMLElement | null)?.tagName || "";
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (ke.key === " " && hovered) {
      const inst = insts.get(opts.keyOf(hovered));
      if (!inst || inst.wrap !== hovered) return;
      ke.preventDefault(); // no page scroll / native button click
      setPinned(inst, !pins.includes(inst.key));
    } else if (ke.key === "Escape" && pins.length) {
      [...pins].forEach((k) => {
        const inst = insts.get(k);
        if (inst) setPinned(inst, false);
      });
      pins = [];
    }
  }

  _syncPins = () => {
    if (!pins.length) return;
    const wraps = new Map<string, HTMLElement>();
    document.querySelectorAll<HTMLElement>(opts.selector).forEach((w) => wraps.set(opts.keyOf(w), w));
    for (const key of [...pins]) {
      const inst = insts.get(key);
      const wrap = wraps.get(key);
      if (!wrap) {
        pins = pins.filter((k) => k !== key);
        remove(key);
        continue;
      }
      if (!inst || inst.wrap === wrap) continue;
      io?.unobserve(inst.wrap);
      inst.wrap = wrap;
      wrap.appendChild(inst.box);
      wrap.classList.add("clip-pinned");
      io?.observe(wrap);
      void inst.video.play().catch(() => undefined);
    }
    if (hovered && !hovered.isConnected) hovered = null;
  };

  const events: [string, (e: Event) => void][] = [
    ["mouseover", onOver],
    ["mouseout", onOut],
    ["mousemove", onMove],
    ["mousedown", onDown],
    ["mouseup", onUp],
    ["dblclick", onDbl],
    ["keydown", onKey],
  ];
  for (const [type, fn] of events) document.addEventListener(type, fn);
  _cleanup = () => {
    cancelPending();
    cancelBubbleTimer();
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    drag = null;
    pins = [];
    [...insts.keys()].forEach(remove);
    io?.disconnect();
    for (const [type, fn] of events) document.removeEventListener(type, fn);
  };
}
