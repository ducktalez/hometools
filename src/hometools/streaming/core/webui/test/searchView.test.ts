import { describe, it, expect, vi, afterEach } from "vitest";
import { installState, item } from "./helpers";
import { searchTitle, searchFolderRows, globalSearch, exitGlobalSearch, navigateToSearchFolder } from "../src/searchView";
import type { SearchViewHooks } from "../src/searchView";

afterEach(() => vi.unstubAllGlobals());

function hooks(over: Partial<SearchViewHooks> = {}): SearchViewHooks {
  return {
    effectiveThreshold: () => 0,
    showHidden: () => false,
    esc: (s) => String(s),
    filePlaceholder: "ph",
    icFolderPlay: "ic",
    enterTrackListView: vi.fn(),
    showFolderView: vi.fn(),
    playItem: vi.fn(),
    markActive: vi.fn(),
    ...over,
  };
}

describe("labels", () => {
  it("title singular/plural", () => {
    expect(searchTitle(1)).toBe("1 Ergebnis");
    expect(searchTitle(0)).toBe("0 Ergebnisse");
    expect(searchTitle(5)).toBe("5 Ergebnisse");
  });
});

describe("globalSearch", () => {
  it("sets state before entering the shared list view", () => {
    const s = installState({ allItems: [item("x/Abba.mp3", { title: "Abba" }), item("y/Other.mp3", { title: "Other" })] });
    const order: string[] = [];
    const h = hooks({
      enterTrackListView: vi.fn((o) => {
        order.push("enter");
        expect(s.inPlaylist).toBe(true);
        expect(s.playlistItems).toHaveLength(1);
        expect(o).toEqual({ title: "1 Ergebnis", isSearch: true });
      }),
    });
    globalSearch("ABBA", h);
    expect(order).toEqual(["enter"]);
    expect(s.globalSearchActive).toBe(true);
  });

  it("hidden tracks stay in the list for the filter chain, but not in the title count", () => {
    const s = installState({ allItems: [item("Abba 1.mp3", { rating: 1 }), item("Abba 2.mp3")] });
    const h = hooks({ effectiveThreshold: () => 2 });
    globalSearch("abba", h);
    expect(s.playlistItems).toHaveLength(2);
    expect(h.enterTrackListView).toHaveBeenCalledWith({ title: "1 Ergebnis", isSearch: true });
  });

  it("folder rows only in search mode, narrowed by the in-list filter", () => {
    vi.stubGlobal("document", { createElement: () => ({ addEventListener: vi.fn() }) });
    const s = installState({ allItems: [item("Abba/x.mp3"), item("Abba Live/y.mp3")] });
    const h = hooks();
    globalSearch("abba", h);
    expect(searchFolderRows("", h)).toHaveLength(2);
    expect(searchFolderRows("live", h)).toHaveLength(1);
    s.globalSearchActive = false;
    expect(searchFolderRows("", h)).toHaveLength(0);
  });

  it("no state bridge -> no-op", () => {
    (globalThis as unknown as { window: object }).window = {};
    const h = hooks();
    globalSearch("a", h);
    expect(h.enterTrackListView).not.toHaveBeenCalled();
  });
});

describe("exit / navigate", () => {
  function stubInput() {
    const inp = { value: "abc" };
    vi.stubGlobal("document", { getElementById: () => inp });
    return inp;
  }
  it("exitGlobalSearch clears input, flag, shows folder view", () => {
    const s = installState({ globalSearchActive: true });
    const inp = stubInput();
    const h = hooks();
    exitGlobalSearch(h);
    expect(s.globalSearchActive).toBe(false);
    expect(inp.value).toBe("");
    expect(h.showFolderView).toHaveBeenCalledTimes(1);
  });
  it("navigateToSearchFolder sets currentPath", () => {
    const s = installState({ globalSearchActive: true, currentPath: "" });
    stubInput();
    const h = hooks();
    navigateToSearchFolder("a/b", h);
    expect(s.currentPath).toBe("a/b");
    expect(s.globalSearchActive).toBe(false);
    expect(h.showFolderView).toHaveBeenCalled();
  });
});

