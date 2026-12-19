import { describe, it, expect, vi, afterEach } from "vitest";
import { effectiveDuration, initTimeline, KEY_SEEK_STEP } from "../src/timeline";

afterEach(() => vi.unstubAllGlobals());

function fakeTrack() {
  const kids: Record<string, { innerHTML: string; style: Record<string, string>; hidden?: boolean }> = {};
  for (const k of ["ht-pl-wave", "ht-pl-buffered", "ht-pl-progress", "ht-pl-handle", "ht-pl-marks", "ht-pl-over"])
    kids[k] = { innerHTML: "", style: {} };
  const ev: Record<string, (e: unknown) => void> = {};
  const attrs: Record<string, string> = {};
  const el = {
    tabIndex: -1,
    classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
    querySelector: (s: string) => kids[s.slice(1)] || null,
    insertAdjacentHTML: () => undefined,
    getAttribute: (k: string) => (k in attrs ? attrs[k] : null),
    setAttribute: (k: string, v: string) => (attrs[k] = String(v)),
    addEventListener: (t: string, f: (e: unknown) => void) => (ev[t] = f),
    removeEventListener: vi.fn(),
  };
  return { el, ev, kids, attrs };
}

function hooks(over: Record<string, unknown> = {}) {
  return {
    timeCur: { textContent: "" } as HTMLElement,
    timeDur: { textContent: "" } as HTMLElement,
    track: null,
    isVideoPlayer: false,
    crossfadeDuration: 0,
    fmtTime: (s: number) => "t" + s,
    getItemDuration: () => 0,
    setItemDuration: vi.fn(),
    saveProgressNow: vi.fn(),
    saveProgressDebounced: vi.fn(),
    updateSkipIntroBtn: vi.fn(),
    startCrossfade: vi.fn(),
    ...over,
  };
}

function stubEnv() {
  vi.stubGlobal("document", { hidden: false, addEventListener: vi.fn() });
  vi.stubGlobal("window", { addEventListener: vi.fn() });
}

describe("timeline", () => {
  it("effectiveDuration: player first, catalog fallback", () => {
    vi.stubGlobal("document", { hidden: false });
    expect(effectiveDuration({ player: { duration: 120 } as HTMLMediaElement, getItemDuration: () => 99 })).toBe(120);
    expect(effectiveDuration({ player: { duration: NaN } as HTMLMediaElement, getItemDuration: () => 99 })).toBe(99);
    expect(effectiveDuration({ player: { duration: NaN } as HTMLMediaElement, getItemDuration: () => 0 })).toBe(0);
  });
  it("loadedmetadata stores duration and updates labels", () => {
    stubEnv();
    const ev: Record<string, () => void> = {};
    const player = { duration: 61, currentTime: 0, addEventListener: (t: string, f: () => void) => (ev[t] = f) };
    const h = hooks();
    initTimeline({ ...h, player: player as unknown as HTMLMediaElement });
    ev.loadedmetadata();
    expect(h.setItemDuration).toHaveBeenCalledWith(61);
    expect(h.timeDur.textContent).toBe("t61");
  });
  it("timeupdate moves core seekbar + aria", () => {
    stubEnv();
    const ev: Record<string, () => void> = {};
    const player = { duration: 200, currentTime: 50, addEventListener: (t: string, f: () => void) => (ev[t] = f) };
    const t = fakeTrack();
    initTimeline({ ...hooks(), player: player as unknown as HTMLMediaElement, track: t.el as unknown as HTMLElement });
    ev.timeupdate();
    expect(t.kids["ht-pl-progress"].style.width).toBe("25.00%");
    expect(t.attrs.role).toBe("slider");
    expect(t.attrs["aria-valuenow"]).toBe("50");
  });
  it("arrow key seeks player by KEY_SEEK_STEP and saves", () => {
    stubEnv();
    const pev: Record<string, () => void> = {};
    const player = { duration: 100, currentTime: 20, addEventListener: (t: string, f: () => void) => (pev[t] = f) };
    const t = fakeTrack();
    const h = hooks();
    initTimeline({ ...h, player: player as unknown as HTMLMediaElement, track: t.el as unknown as HTMLElement });
    pev.timeupdate();
    const e = { key: "ArrowRight", preventDefault: vi.fn(), stopPropagation: vi.fn() };
    t.ev.keydown(e);
    expect(player.currentTime).toBe(20 + KEY_SEEK_STEP);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(h.saveProgressNow).toHaveBeenCalled();
    expect(h.timeCur.textContent).toBe("t25");
  });
});

