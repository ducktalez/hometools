import { describe, it, expect, vi, afterEach } from "vitest";
import {
  segmentAt,
  segmentOfTime,
  segTicksHtml,
  validClipMeta,
  installClipPreview,
  destroyClipPreview,
  invalidateClip,
  togglePinOrder,
  paintRange,
  nextSelected,
  toggleAll,
} from "../src/clipPreview";

afterEach(() => {
  destroyClipPreview();
  invalidateClip();
  vi.unstubAllGlobals();
});

describe("segmentAt", () => {
  it("maps x to segment and clamps", () => {
    expect(segmentAt(0, 100, 10)).toBe(0);
    expect(segmentAt(55, 100, 10)).toBe(5);
    expect(segmentAt(100, 100, 10)).toBe(9);
    expect(segmentAt(-5, 100, 10)).toBe(0);
    expect(segmentAt(50, 0, 10)).toBe(0);
    expect(segmentAt(50, 100, 1)).toBe(0);
  });
});

describe("segmentOfTime", () => {
  it("maps clip time to segment", () => {
    expect(segmentOfTime(0, 1.5, 10)).toBe(0);
    expect(segmentOfTime(1.5, 1.5, 10)).toBe(1);
    expect(segmentOfTime(4.4, 1.5, 10)).toBe(2);
    expect(segmentOfTime(99, 1.5, 10)).toBe(9);
    expect(segmentOfTime(3, 0, 10)).toBe(0);
  });
});

describe("validClipMeta", () => {
  it("accepts consistent meta", () => {
    expect(validClipMeta({ url: "/x", seg_len: 1.5, starts: [1, 2], count: 2 })).toBe(true);
  });
  it("rejects broken meta", () => {
    expect(validClipMeta(null)).toBe(false);
    expect(validClipMeta({ url: "/x", seg_len: 0, starts: [1], count: 1 })).toBe(false);
    expect(validClipMeta({ url: "/x", seg_len: 1, starts: [], count: 0 })).toBe(false);
    expect(validClipMeta({ url: "/x", seg_len: 1, starts: [1, 2], count: 3 })).toBe(false);
    expect(validClipMeta({ seg_len: 1, starts: [1], count: 1 })).toBe(false);
  });
});

describe("segTicksHtml", () => {
  it("renders one span per segment", () => {
    expect(segTicksHtml(3)).toBe('<div class="clip-segs"><span></span><span></span><span></span></div>');
  });
});

describe("togglePinOrder", () => {
  it("adds, removes and evicts the oldest beyond max", () => {
    expect(togglePinOrder([], "a")).toEqual([["a"], []]);
    expect(togglePinOrder(["a", "b"], "a")).toEqual([["b"], []]);
    expect(togglePinOrder(["a", "b"], "c", 2)).toEqual([["b", "c"], ["a"]]);
  });
});

describe("paintRange", () => {
  it("adds or removes the dragged range on top of the base", () => {
    expect([...paintRange(new Set([8]), 1, 3, true)].sort()).toEqual([1, 2, 3, 8]);
    expect([...paintRange(new Set([1, 2, 3, 8]), 3, 2, false)].sort()).toEqual([1, 8]);
  });
});

describe("nextSelected", () => {
  it("keeps allowed segments and wraps to the next selected", () => {
    expect(nextSelected(new Set(), 4, 10)).toBe(4);
    expect(nextSelected(new Set([2, 3]), 3, 10)).toBe(3);
    expect(nextSelected(new Set([2, 3]), 4, 10)).toBe(2);
    expect(nextSelected(new Set([7]), 0, 10)).toBe(7);
  });
});

describe("toggleAll", () => {
  it("selects all unless all are selected", () => {
    expect([...toggleAll(new Set(), 3)]).toEqual([0, 1, 2]);
    expect([...toggleAll(new Set([1]), 3)]).toEqual([0, 1, 2]);
    expect(toggleAll(new Set([0, 1, 2]), 3).size).toBe(0);
  });
});

describe("installClipPreview lifecycle", () => {
  const opts = { selector: "[data-x]", keyOf: () => "1", load: () => Promise.resolve(null) };

  it("is a no-op without hover capability", () => {
    const add = vi.fn();
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal("document", { addEventListener: add, removeEventListener: vi.fn() });
    installClipPreview(opts);
    expect(add).not.toHaveBeenCalled();
  });

  it("adds listeners and removes the same handlers on destroy / re-install", () => {
    const add = vi.fn();
    const remove = vi.fn();
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
    vi.stubGlobal("document", { addEventListener: add, removeEventListener: remove });
    installClipPreview(opts);
    expect(add.mock.calls.map((c) => c[0])).toEqual(["mouseover", "mouseout", "mousemove", "mousedown", "mouseup", "dblclick", "keydown"]);
    installClipPreview(opts); // re-install cleans up first
    expect(remove).toHaveBeenCalledTimes(7);
    for (let i = 0; i < 7; i++) expect(remove.mock.calls[i]).toEqual(add.mock.calls[i]);
    destroyClipPreview();
    expect(remove).toHaveBeenCalledTimes(14);
    destroyClipPreview();
    expect(remove).toHaveBeenCalledTimes(14);
  });

});
