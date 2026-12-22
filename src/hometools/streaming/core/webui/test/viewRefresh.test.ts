import { describe, it, expect, vi } from "vitest";
import { installState, item } from "./helpers";
import { nextIndexAfterRemoval, refreshCurrentView, remapItems, type ViewRefreshHooks } from "../src/viewRefresh";
import { collectDupeItems, dupeListTitle, DUPLICATES_ID } from "../src/dupePanel";
import { OFFLINE_PATH } from "../src/backNav";
import type { HtState } from "../src/stateBridge";

const paths = (xs: CatalogItem[]) => xs.map((x) => x.relative_path);

/** Unfiltered list; applyFilter behaves like the app: playlistItems -> filteredItems. */
function hooks(s: HtState, over: Partial<ViewRefreshHooks> = {}): ViewRefreshHooks {
  return {
    showFolderView: vi.fn(),
    folderItems: vi.fn(() => []),
    duplicates: vi.fn(() => {
      const byName: Record<string, number[]> = {};
      s.allItems.forEach((it, i) => (byName[it.relative_path.split("/")[1]] ||= []).push(i));
      const map = Object.fromEntries(Object.entries(byName).filter(([, v]) => v.length > 1));
      return { groups: Object.keys(map).length, items: collectDupeItems(map, s.allItems) as unknown as CatalogItem[] };
    }),
    resolvePlaylist: vi.fn(() => null),
    setTitle: vi.fn(),
    searchTerm: () => "",
    globalSearch: vi.fn(),
    computeFiltered: () => s.playlistItems,
    applyFilter: vi.fn(() => {
      s.filteredItems = s.playlistItems.slice();
    }),
    playingPath: () => "",
    renderedRows: () => 0,
    ensureRenderedTo: vi.fn(),
    markActive: vi.fn(),
    ...over,
  };
}
function open(id: string, list: string[], all: string[], over: Partial<HtState> = {}): HtState {
  const items = list.map((p) => item(p));
  return installState({ allItems: all.map((p) => item(p)), playlistItems: items, filteredItems: items.slice(), inPlaylist: true, currentPlaylistId: id, ...over });
}

describe("refreshCurrentView: duplicates", () => {
  it("pair dissolved: survivor goes too, list stays open", () => {
    const s = open(DUPLICATES_ID, ["1/a", "2/a", "1/b", "2/b"], ["2/a", "1/b", "2/b"], { currentIndex: 3 });
    const h = hooks(s);
    refreshCurrentView(h);
    expect(paths(s.filteredItems)).toEqual(["1/b", "2/b"]);
    expect(s.currentIndex).toBe(1);
    expect(h.setTitle).toHaveBeenCalledWith(dupeListTitle(1));
    expect(h.showFolderView).not.toHaveBeenCalled();
    expect(s.currentPlaylistId).toBe(DUPLICATES_ID);
  });
  it("group of three keeps the other two", () => {
    const s = open(DUPLICATES_ID, ["1/a", "2/a", "3/a"], ["2/a", "3/a"]);
    refreshCurrentView(hooks(s));
    expect(paths(s.filteredItems)).toEqual(["2/a", "3/a"]);
  });
  it("last group gone: empty list, still open", () => {
    const s = open(DUPLICATES_ID, ["1/a", "2/a"], ["2/a"], { currentIndex: 1 });
    const h = hooks(s);
    refreshCurrentView(h);
    expect(s.filteredItems).toEqual([]);
    expect(s.currentIndex).toBe(-1);
    expect(h.applyFilter).toHaveBeenCalledWith(true);
    expect(h.showFolderView).not.toHaveBeenCalled();
  });
});

describe("refreshCurrentView: other views", () => {
  it("folder grid open: re-render grid only", () => {
    const s = installState({ allItems: [item("a")] });
    const h = hooks(s);
    refreshCurrentView(h);
    expect(h.showFolderView).toHaveBeenCalledTimes(1);
    expect(h.applyFilter).not.toHaveBeenCalled();
  });
  it("folder list: items of the folder; empty folder falls back to grid", () => {
    const s = open("", ["f/a", "f/b"], ["f/b"], { currentPath: "f" });
    const h = hooks(s, { folderItems: () => [item("f/b")] });
    refreshCurrentView(h);
    expect(paths(s.filteredItems)).toEqual(["f/b"]);
    const h2 = hooks(s);
    refreshCurrentView(h2);
    expect(h2.showFolderView).toHaveBeenCalled();
  });
  it("playlist: keeps its order, drops missing, takes fresh objects", () => {
    const s = open("pl", ["b", "x", "a"], ["a", "b"]);
    refreshCurrentView(hooks(s, { resolvePlaylist: () => [item("a"), item("b")] }));
    expect(paths(s.filteredItems)).toEqual(["b", "a"]);
    expect(s.filteredItems[0]).toBe(s.allItems[1]);
  });
  it("playlist: new members switch to the resolved list", () => {
    const s = open("__favorites__", ["b"], ["a", "b"]);
    refreshCurrentView(hooks(s, { resolvePlaylist: () => [item("a"), item("b")] }));
    expect(paths(s.filteredItems)).toEqual(["a", "b"]);
  });
  it("all titles follow the catalog", () => {
    const s = open("__alltitles__", ["a"], ["a", "b"]);
    refreshCurrentView(hooks(s));
    expect(paths(s.filteredItems)).toEqual(["a", "b"]);
  });
  it("offline list untouched by the catalog", () => {
    const s = open(OFFLINE_PATH, ["off"], []);
    refreshCurrentView(hooks(s));
    expect(paths(s.filteredItems)).toEqual(["off"]);
  });
  it("search: reruns with the current term, index follows playing track", () => {
    const s = open("", ["a", "b"], ["b"], { globalSearchActive: true, currentIndex: 1 });
    const h = hooks(s, {
      searchTerm: () => "foo",
      playingPath: () => "b",
      globalSearch: vi.fn(() => {
        s.filteredItems = [item("b")];
      }),
    });
    refreshCurrentView(h);
    expect(h.globalSearch).toHaveBeenCalledWith("foo");
    expect(s.currentIndex).toBe(0);
    expect(h.markActive).toHaveBeenCalled();
    expect(h.showFolderView).not.toHaveBeenCalled();
  });
  it("restores the rendered row count, capped to the new length", () => {
    const s = open("__alltitles__", ["a", "b", "c"], ["a", "b"]);
    const h = hooks(s, { renderedRows: () => 3 });
    refreshCurrentView(h);
    expect(h.ensureRenderedTo).toHaveBeenCalledWith(1);
  });
});

describe("helpers", () => {
  it("remapItems keeps order, drops missing", () => {
    expect(paths(remapItems([item("b"), item("x"), item("a")], [item("a"), item("b")]))).toEqual(["b", "a"]);
  });
  it("nextIndexAfterRemoval: first survivor behind, else last", () => {
    const before = ["a1", "a2", "b1", "b2"].map((p) => item(p));
    expect(nextIndexAfterRemoval(before, 0, before.slice(2))).toBe(0);
    expect(nextIndexAfterRemoval(before, 3, before.slice(0, 2))).toBe(1);
  });
});
