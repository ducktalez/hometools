import { describe, it, expect, vi, afterEach } from "vitest";
import { initApiPaths } from "../src/apiPaths";
import { parseWaveformPeaks, initWaveform, generateWaveform, drawWaveform, destroyWaveform } from "../src/waveform";

afterEach(() => {
  destroyWaveform();
  vi.unstubAllGlobals();
});

describe("parseWaveformPeaks", () => {
  it("stereo", () => {
    expect(parseWaveformPeaks({ peaks_l: [1, 2], peaks_r: [3, 4] })).toEqual({ left: [1, 2], right: [3, 4] });
  });
  it("stereo with empty right -> mono-ish", () => {
    expect(parseWaveformPeaks({ peaks_l: [1], peaks_r: [] })).toEqual({ left: [1], right: null });
  });
  it("legacy mono", () => {
    expect(parseWaveformPeaks({ peaks: [5, 6] })).toEqual({ left: [5, 6], right: null });
  });
  it("invalid", () => {
    expect(parseWaveformPeaks(null)).toBeNull();
    expect(parseWaveformPeaks({})).toBeNull();
    expect(parseWaveformPeaks({ peaks: [] })).toBeNull();
    expect(parseWaveformPeaks("x")).toBeNull();
  });
});

function setup(audio = true) {
  initApiPaths("/api/audio/items");
  const calls: string[] = [];
  const ctx = new Proxy(
    { fillStyle: "", globalAlpha: 1 } as Record<string, unknown>,
    {
      get: (t, k: string) => (k in t ? t[k] : (...a: unknown[]) => calls.push(k + ":" + a.join(","))),
      set: (t, k: string, v) => ((t[k] = v), true),
    }
  );
  const canvas = { offsetWidth: 100, offsetHeight: 20, width: 0, height: 0, getContext: () => ctx };
  const resize: Array<() => void> = [];
  vi.stubGlobal("window", {
    addEventListener: (_e: string, f: () => void) => resize.push(f),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => " #f00 " }));
  const frac = { cur: 0.25 };
  const shown: boolean[] = [];
  initWaveform({
    canvas: canvas as never,
    isAudioMode: audio,
    currentFraction: () => frac.cur,
    onPeaks: (on) => shown.push(on),
  });
  return { calls, canvas, resize, frac, shown };
}

function stubPeaks(data: unknown = { peaks_l: [0.5, 1], peaks_r: [0.2, 0.4] }) {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(data) })));
}

const rects = (c: { calls: string[] }) => c.calls.filter((x) => x.startsWith("fillRect")).length;

describe("waveform draw / generate", () => {
  it("initial draw sizes canvas, no peaks -> only clear", () => {
    const c = setup();
    expect(c.canvas.width).toBe(100);
    expect(c.canvas.height).toBe(20);
    expect(c.calls.some((x) => x.startsWith("clearRect"))).toBe(true);
    expect(rects(c)).toBe(0);
    expect(c.shown).toEqual([false]);
  });

  it("generate fetches peaks via apiUrl and draws bars", async () => {
    const c = setup();
    stubPeaks();
    c.calls.length = 0;
    generateWaveform("u", "A/b.mp3");
    await new Promise((r) => setTimeout(r, 0));
    expect((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]).toBe(
      "/api/audio/waveform?path=A%2Fb.mp3"
    );
    // stereo: centre line + 2 bars * (left + right)
    expect(rects(c)).toBe(1 + 4);
    expect(c.shown).toEqual([false, true]);
  });

  it("mono peaks: one rect per bar", async () => {
    const c = setup();
    stubPeaks({ peaks: [0.1, 0.2, 0.3] });
    generateWaveform("u", "x");
    await new Promise((r) => setTimeout(r, 0));
    c.calls.length = 0;
    drawWaveform(0.5);
    expect(rects(c)).toBe(3);
  });

  it("no relPath -> no fetch", () => {
    setup();
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    generateWaveform("u");
    expect(f).not.toHaveBeenCalled();
  });

  it("video mode: generate is a no-op", () => {
    setup(false);
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    generateWaveform("u", "x");
    expect(f).not.toHaveBeenCalled();
  });

  it("failed fetch keeps no peaks (canvas empty)", async () => {
    const c = setup();
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false })));
    generateWaveform("u", "x");
    await new Promise((r) => setTimeout(r, 0));
    c.calls.length = 0;
    drawWaveform(0.5);
    expect(rects(c)).toBe(0);
    expect(c.shown).toEqual([false]);
  });

  it("resize redraws with currentFraction", async () => {
    const c = setup();
    stubPeaks({ peaks: [0.5, 0.5, 0.5, 0.5] });
    generateWaveform("u", "x");
    await new Promise((r) => setTimeout(r, 0));
    const styles: string[] = [];
    c.calls.length = 0;
    c.frac.cur = 0.5;
    const ctx = (c.canvas.getContext() as Record<string, unknown>);
    const orig = ctx.fillRect;
    ctx.fillRect = (...a: unknown[]) => { styles.push(String(ctx.fillStyle)); (orig as (...b: unknown[]) => void)(...a); };
    c.resize[0]();
    expect(styles).toEqual(["#f00", "#f00", "#999", "#999"]);
  });
});
