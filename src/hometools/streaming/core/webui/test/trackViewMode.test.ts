import { describe, it, expect, vi, afterEach } from "vitest";
import { isTrackViewVisible, applyTrackViewMode, toggleTrackViewMode } from "../src/trackViewMode";
import type { TrackViewModeHooks } from "../src/trackViewMode";
import { applyFolderViewMode } from "../src/trackViewMode";

afterEach(() => vi.unstubAllGlobals());

function setup(mode: string, visible = true) {
  const store: Record<string, string> = {};
  vi.stubGlobal("localStorage", { setItem: (k: string, v: string) => (store[k] = v) });
  let hdr: { id: string; className: string; innerHTML: string; remove(): void } | null = null;
  let click: (e: unknown) => void = () => {};
  const inserted = vi.fn();
  const cols = vi.fn();
  vi.stubGlobal("document", {
    getElementById: () => hdr,
    createElement: () => {
      hdr = { id: "", className: "", innerHTML: "", addEventListener: (t: string, f: (e: unknown) => void) => { if (t === "click") click = f; }, removeEventListener: vi.fn(), remove: () => (hdr = null) } as never;
      return hdr;
    },
  });
  const tl = new Set<string>();
  const tv = new Set<string>();
  if (!visible) tv.add("view-hidden");
  const vt = new Set<string>();
  let m = mode;
  const h = {
    trackList: {
      classList: { toggle: (c: string, on: boolean) => (on ? tl.add(c) : tl.delete(c)) },
      parentNode: { insertBefore: inserted },
    },
    trackView: { classList: { contains: (c: string) => tv.has(c) }, style: { setProperty: cols } },
    viewToggle: {
      innerHTML: "",
      title: "",
      classList: { toggle: (c: string, on: boolean) => (on ? vt.add(c) : vt.delete(c)) },
    },
    headerHtml: () => "<hdr>",
    template: () => "1px 2px",
    onSort: vi.fn(),
    onMoveColumn: vi.fn(),
    icList: "LIST",
    icTable: "TABLE",
    getMode: () => m,
    setMode: (x: string) => (m = x),
    rerender: vi.fn(),
  } as unknown as TrackViewModeHooks;
  return { h, tl, store, inserted, cols, click: (d: object) => click({ target: { closest: () => ({ dataset: d }) } }), mode: () => m };
}

function fv(viewMode: string) {
  const g = new Set<string>();
  const t = new Set<string>();
  const toggle = { innerHTML: "", title: "", classList: { add: (c: string) => t.add(c), remove: (c: string) => t.delete(c) } };
  applyFolderViewMode({
    folderGrid: { classList: { add: (c: string) => g.add(c), remove: (c: string) => g.delete(c) } } as unknown as HTMLElement,
    viewToggle: toggle as unknown as HTMLElement,
    icList: "LIST",
    icGrid: "GRID",
    viewMode,
  });
  return { g, t, toggle };
}

describe("trackViewMode", () => {
  it("visibility", () => {
    expect(isTrackViewVisible(null)).toBe(false);
    expect(isTrackViewVisible({ classList: { contains: () => true } } as unknown as HTMLElement)).toBe(false);
    expect(isTrackViewVisible({ classList: { contains: () => false } } as unknown as HTMLElement)).toBe(true);
  });
  it("apply table mode adds class + header", () => {
    const t = setup("table");
    applyTrackViewMode(t.h);
    expect(t.tl.has("table-mode")).toBe(true);
    expect(t.inserted).toHaveBeenCalled();
    expect(t.cols).toHaveBeenCalledWith("--track-cols", "1px 2px");
  });
  it("header: click sorts", () => {
    const t = setup("table");
    applyTrackViewMode(t.h);
    t.click({ sort: "album" });
    expect(t.h.onSort).toHaveBeenCalledWith("album");
  });
  it("toggle flips, persists, rerenders", () => {
    const t = setup("rows");
    toggleTrackViewMode(t.h);
    expect(t.mode()).toBe("table");
    expect(t.store["ht-track-view-mode"]).toBe("table");
    expect(t.h.rerender).toHaveBeenCalled();
  });
});

describe("applyFolderViewMode", () => {
  it("list mode shows grid icon", () => {
    const r = fv("list");
    expect(r.g.has("list-mode")).toBe(true);
    expect(r.toggle.innerHTML).toBe("GRID");
  });
  it("grid mode clears list-mode", () => {
    const r = fv("grid");
    expect(r.g.size).toBe(0);
    expect(r.toggle.innerHTML).toBe("LIST");
  });
});
