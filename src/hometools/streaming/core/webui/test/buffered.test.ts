import { describe, it, expect, vi, afterEach } from "vitest";
import { bufferedSpans, splitSpans, inSpans } from "../src/player/buffered";
import { createSeekbar } from "../src/player/seekbar";
import { initWaveform, drawWaveform, destroyWaveform, generateWaveform } from "../src/waveform";
import { initApiPaths } from "../src/apiPaths";
import { initTimeline } from "../src/timeline";

afterEach(() => {
  destroyWaveform();
  vi.unstubAllGlobals();
});

const tr = (...r: Array<[number, number]>) => ({ length: r.length, start: (i: number) => r[i][0], end: (i: number) => r[i][1] });

describe("bufferedSpans", () => {
  it("fractions, sorted, merged, clamped", () => {
    expect(bufferedSpans(tr([50, 80], [0, 10], [79, 120]), 100)).toEqual([
      [0, 0.1],
      [0.5, 1],
    ]);
  });
  it("bad input -> []", () => {
    expect(bufferedSpans(null, 100)).toEqual([]);
    expect(bufferedSpans(tr([0, 10]), 0)).toEqual([]);
    expect(bufferedSpans(tr([0, 10]), NaN)).toEqual([]);
    expect(bufferedSpans(tr([0, 10]), Infinity)).toEqual([]);
    const bad = { length: 1, start: () => { throw new Error("x"); }, end: () => 1 };
    expect(bufferedSpans(bad, 10)).toEqual([]);
  });
  it("drops empty spans", () => {
    expect(bufferedSpans(tr([5, 5]), 10)).toEqual([]);
  });
});

describe("splitSpans / inSpans", () => {
  it("splits at playhead", () => {
    expect(splitSpans([[0, 0.1], [0.4, 0.8]], 0.5)).toEqual({ played: [[0, 0.1], [0.4, 0.5]], ahead: [[0.5, 0.8]] });
  });
  it("all ahead / all played", () => {
    expect(splitSpans([[0.2, 0.3]], 0)).toEqual({ played: [], ahead: [[0.2, 0.3]] });
    expect(splitSpans([[0.2, 0.3]], 1)).toEqual({ played: [[0.2, 0.3]], ahead: [] });
  });
  it("inSpans", () => {
    expect(inSpans([[0.2, 0.3]], 0.25)).toBe(true);
    expect(inSpans([[0.2, 0.3]], 0.5)).toBe(false);
  });
});

function fakeEl() {
  const cls = new Set<string>();
  const kids: Record<string, { innerHTML: string; style: Record<string, string>; hidden?: boolean; insertAdjacentHTML: () => void }> = {};
  for (const k of ["ht-pl-wave", "ht-pl-buffered", "ht-pl-progress", "ht-pl-handle", "ht-pl-marks", "ht-pl-over"])
    kids[k] = { innerHTML: "", style: {}, insertAdjacentHTML: () => undefined };
  return {
    kids,
    el: {
      classList: { add: (c: string) => cls.add(c), remove: (c: string) => cls.delete(c), toggle: (c: string, on: boolean) => (on ? cls.add(c) : cls.delete(c)), has: (c: string) => cls.has(c) },
      querySelector: (s: string) => kids[s.slice(1)] || null,
      insertAdjacentHTML: () => undefined,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
    cls,
  };
}

describe("seekbar buffered layer", () => {
  it("renders played/ahead segments, toggles .buf", () => {
    const f = fakeEl();
    const sb = createSeekbar(f.el as never, { duration: () => 100, onSeek: vi.fn() });
    sb.setBuffered([[0, 0.1], [0.4, 0.8]]);
    sb.setProgress(50);
    const html = f.kids["ht-pl-buffered"].innerHTML;
    expect(f.cls.has("buf")).toBe(true);
    expect(html.match(/ht-pl-buf played/g)?.length).toBe(2);
    expect(html).toContain('class="ht-pl-buf" style="left:50.00%;width:30.00%"');
    expect(f.kids["ht-pl-progress"].style.width).toBe("50.00%");
  });
  it("null spans -> plain fill, no segments", () => {
    const f = fakeEl();
    const sb = createSeekbar(f.el as never, { duration: () => 100, onSeek: vi.fn() });
    sb.setBuffered([[0, 0.5]]);
    sb.setBuffered(null);
    expect(f.cls.has("buf")).toBe(false);
    expect(f.kids["ht-pl-buffered"].innerHTML).toBe("");
  });
  it("handle follows playhead, hidden when live", () => {
    const f = fakeEl();
    const sb = createSeekbar(f.el as never, { duration: () => 200, onSeek: vi.fn() });
    sb.setProgress(50);
    expect(f.kids["ht-pl-handle"].style.left).toBe("25.00%");
    expect(f.kids["ht-pl-handle"].hidden).toBe(false);
    const g = fakeEl();
    createSeekbar(g.el as never, { duration: () => 200, onSeek: vi.fn(), seekable: false }).setProgress(0);
    expect(g.kids["ht-pl-handle"].hidden).toBe(true);
  });
  it("live seekbar ignores buffered", () => {
    const f = fakeEl();
    const sb = createSeekbar(f.el as never, { duration: () => 100, onSeek: vi.fn(), seekable: false });
    sb.setBuffered([[0, 0.5]]);
    expect(f.cls.has("buf")).toBe(false);
  });
});

async function setupWave(spans: () => Array<[number, number]> | null) {
  initApiPaths("/api/audio/items");
  const rects: Array<{ x: number; style: string; alpha: number }> = [];
  const ctx: Record<string, unknown> = { fillStyle: "", globalAlpha: 1 };
  ctx.fillRect = (x: number, _y: number, w: number) => {
    if (w < 100) rects.push({ x: Math.round(x), style: String(ctx.fillStyle), alpha: Number(ctx.globalAlpha) });
  };
  for (const k of ["clearRect", "beginPath", "arc", "fill"]) ctx[k] = () => undefined;
  const canvas = { offsetWidth: 100, offsetHeight: 20, width: 0, height: 0, getContext: () => ctx };
  vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "#f00" }));
  const pk = Array(10).fill(1);
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ peaks_l: pk, peaks_r: pk }) })));
  initWaveform({ canvas: canvas as never, isAudioMode: true, currentFraction: () => 0, bufferedSpans: spans });
  generateWaveform("u", "a.mp3");
  await new Promise((r) => setTimeout(r, 0));
  return rects;
}

/** Per bar (left channel only): "a" = accent alpha, "-" = gray. */
function bars(rects: Array<{ x: number; style: string; alpha: number }>): string {
  return rects
    .filter((_, i) => i % 2 === 0)
    .map((r) => (r.style === "#f00" ? String(r.alpha) : "-"))
    .join(" ");
}

describe("waveform buffered", () => {
  it("played+buffered strong, ahead+buffered faint, gaps gray", async () => {
    const rects = await setupWave(() => [[0, 0.1], [0.4, 0.8]]);
    rects.length = 0;
    drawWaveform(0.5);
    expect(bars(rects)).toBe("0.72 - - - 0.72 0.42 0.42 0.42 - -");
  });
  it("no spans -> played accent, rest gray", async () => {
    const rects = await setupWave(() => []);
    rects.length = 0;
    drawWaveform(0.5);
    expect(bars(rects)).toBe("0.72 0.72 0.72 0.72 0.72 - - - - -");
  });
  it("throwing hook -> same as no spans", async () => {
    const rects = await setupWave(() => {
      throw new Error("x");
    });
    rects.length = 0;
    drawWaveform(0.2);
    expect(bars(rects)).toBe("0.72 0.72 - - - - - - - -");
  });
});

describe("timeline progress event", () => {
  it("redraws waveform on media progress", async () => {
    const rects = await setupWave(() => [[0, 1]]);
    vi.stubGlobal("document", { hidden: false, documentElement: {}, addEventListener: vi.fn() });
    const ev: Record<string, () => void> = {};
    const player = { duration: 100, currentTime: 25, addEventListener: (t: string, f: () => void) => (ev[t] = f) };
    initTimeline({
      player: player as unknown as HTMLMediaElement,
      timeCur: { textContent: "" } as HTMLElement,
      timeDur: { textContent: "" } as HTMLElement,
      track: null,
      isVideoPlayer: false,
      crossfadeDuration: 0,
      fmtTime: String,
      getItemDuration: () => 0,
      setItemDuration: vi.fn(),
      saveProgressNow: vi.fn(),
      saveProgressDebounced: vi.fn(),
      updateSkipIntroBtn: vi.fn(),
      startCrossfade: vi.fn(),
    });
    rects.length = 0;
    ev.progress();
    expect(bars(rects)).toBe("0.72 0.72 0.72 0.42 0.42 0.42 0.42 0.42 0.42 0.42");
  });
});
