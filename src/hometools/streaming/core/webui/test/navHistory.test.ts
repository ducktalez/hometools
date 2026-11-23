import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { navIndex, navMax, setNavMax, canGoBack, canGoForward, initNavButtons, notifyNavChange } from "../src/navHistory";

type L = () => void;
let listeners: Record<string, L[]>;
let store: Record<string, string>;
let hist: { state: unknown; back: () => void; forward: () => void };

beforeEach(() => {
  listeners = {};
  store = {};
  hist = { state: null, back: vi.fn(), forward: vi.fn() };
  vi.stubGlobal("window", {
    addEventListener: (n: string, f: L) => (listeners[n] = (listeners[n] || []).concat(f)),
    removeEventListener: (n: string, f: L) => (listeners[n] = (listeners[n] || []).filter((x) => x !== f)),
    dispatchEvent: (e: Event) => {
      (listeners[e.type] || []).forEach((f) => f());
      return true;
    },
  });
  vi.stubGlobal("history", hist);
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => (store[k] = v),
  });
});
afterEach(() => vi.unstubAllGlobals());

function btn(): HTMLButtonElement {
  const h: Record<string, L[]> = {};
  return {
    disabled: false,
    addEventListener: (n: string, f: L) => (h[n] = (h[n] || []).concat(f)),
    removeEventListener: (n: string, f: L) => (h[n] = (h[n] || []).filter((x) => x !== f)),
    click: () => (h.click || []).forEach((f) => f()),
  } as never;
}

describe("navHistory", () => {
  it("fresh entry: no back, no forward", () => {
    expect(navIndex()).toBe(0);
    expect(navMax()).toBe(0);
    expect(canGoBack()).toBe(false);
    expect(canGoForward()).toBe(false);
  });
  it("position + max drive availability", () => {
    hist.state = { _i: 2 };
    setNavMax(3);
    expect(canGoBack()).toBe(true);
    expect(canGoForward()).toBe(true);
    setNavMax(2);
    expect(canGoForward()).toBe(false);
  });
  it("buttons hidden/shown on nav event, click navigates, cleanup", () => {
    const b = btn();
    const f = btn();
    const off = initNavButtons(b, f);
    expect(b.disabled).toBe(true);
    expect(f.disabled).toBe(true);
    hist.state = { _i: 1 };
    setNavMax(2);
    notifyNavChange();
    expect(b.disabled).toBe(false);
    expect(f.disabled).toBe(false);
    b.click();
    f.click();
    expect(hist.back).toHaveBeenCalled();
    expect(hist.forward).toHaveBeenCalled();
    off();
    hist.state = { _i: 0 };
    notifyNavChange();
    expect(b.disabled).toBe(false);
  });
  it("null buttons: no-op", () => {
    expect(() => initNavButtons(null, null)()).not.toThrow();
  });
});
