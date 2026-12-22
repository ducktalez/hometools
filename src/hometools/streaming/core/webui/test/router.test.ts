import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readUrl, buildUrl, stateKey, createRouter, type RouterHooks } from "../src/router";

describe("router url helpers", () => {
  it("round-trips params", () => {
    const s = readUrl("?view=playlist&path=a%2Fb&track=a%2Fb%2Fc.mp3&fr=3");
    expect(s.view).toBe("playlist");
    expect(s.path).toBe("a/b");
    expect(s.fr).toBe("3");
    expect(buildUrl(s, "/x")).toBe("/x?view=playlist&path=a%2Fb&track=a%2Fb%2Fc.mp3&fr=3");
  });
  it("empty -> bare pathname", () => {
    expect(buildUrl(readUrl(""), "/x")).toBe("/x");
  });
  it("key ignores track/filter params", () => {
    const a = readUrl("?view=folder&path=p&track=t1");
    const b = readUrl("?view=folder&path=p&track=t2&fr=2");
    expect(stateKey(a)).toBe(stateKey(b));
    expect(stateKey(readUrl("?view=folder&path=q"))).not.toBe(stateKey(a));
  });
});

describe("router restore/update", () => {
  let st: Record<string, unknown>;
  let loc: { pathname: string; search: string };
  const pushState = vi.fn();
  const replaceState = vi.fn();
  beforeEach(() => {
    st = {
      allItems: [],
      filteredItems: [],
      currentIndex: -1,
      currentPath: "",
      inPlaylist: false,
      globalSearchActive: false,
      currentPlaylistId: "",
    };
    loc = { pathname: "/", search: "" };
    vi.stubGlobal("window", { htState: st, location: loc, addEventListener: vi.fn() });
    vi.stubGlobal("history", { pushState, replaceState });
    vi.stubGlobal("localStorage", { setItem: vi.fn() });
    vi.stubGlobal("document", { getElementById: () => null });
    pushState.mockClear();
    replaceState.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  function hooks(over: Partial<RouterHooks> = {}): RouterHooks {
    return {
      getUi: () => ({ rating: 0, fav: false, genre: "", showHidden: true, viewMode: "list" }),
      setUi: vi.fn(),
      toolsOpen: () => false,
      openToolsPanel: vi.fn(),
      contentsAt: () => ({ files: [] }),
      itemsUnder: () => [],
      showPlaylist: vi.fn(),
      showFolderView: vi.fn(),
      showUserPlaylistView: vi.fn(),
      showDuplicates: vi.fn(),
      openOfflineLibrary: vi.fn(),
      globalSearch: vi.fn(),
      markActive: vi.fn(),
      updateFilterChips: vi.fn(),
      ...over,
    };
  }

  it("onChange fires on every unsuppressed update, errors swallowed", () => {
    const onChange = vi.fn(() => {
      throw new Error("boom");
    });
    const r = createRouter(hooks({ onChange }));
    r.update();
    expect(onChange).not.toHaveBeenCalled();
    r.restore();
    r.update();
    r.update(); // url unchanged -> still notified
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[0][0]).toMatchObject({ view: "folder" });
  });
  it("update is suppressed until restore", () => {
    const r = createRouter(hooks());
    r.update();
    expect(pushState).not.toHaveBeenCalled();
    r.restore();
    r.update(); // first sync replaces the load entry
    st.currentPath = "movies";
    r.update();
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(pushState.mock.calls[0][2]).toBe("/?view=folder&path=movies");
  });
  it("restore view=folder navigates", () => {
    loc.search = "?view=folder&path=tv";
    const h = hooks();
    createRouter(h).restore();
    expect(st.currentPath).toBe("tv");
    expect(h.showFolderView).toHaveBeenCalled();
  });
  it("restore favorites + filter params applied", () => {
    loc.search = "?view=favorites&fr=4&fh=0";
    const h = hooks();
    createRouter(h).restore();
    expect(h.showUserPlaylistView).toHaveBeenCalledWith("__favorites__");
    expect(h.setUi).toHaveBeenCalledWith({ rating: 4 });
    expect(h.setUi).toHaveBeenCalledWith({ showHidden: false });
  });
  it("duplicates list: own url, restorable, legacy userplaylist link too", () => {
    const r = createRouter(hooks());
    r.restore();
    r.update();
    st.inPlaylist = true;
    st.currentPlaylistId = "__duplicates__";
    r.update();
    expect(pushState.mock.calls[0][2]).toBe("/?view=duplicates");
    for (const q of ["?view=duplicates", "?view=userplaylist&id=__duplicates__"]) {
      loc.search = q;
      const h = hooks();
      createRouter(h).restore();
      expect(h.showDuplicates).toHaveBeenCalledTimes(1);
      expect(h.showUserPlaylistView).not.toHaveBeenCalled();
      expect(h.showFolderView).not.toHaveBeenCalled();
    }
  });
  it("track-only change replaces history", () => {
    const r = createRouter(hooks());
    r.restore();
    st.inPlaylist = true;
    st.currentPath = "a";
    st.filteredItems = [{ relative_path: "a/1.mp3" }, { relative_path: "a/2.mp3" }];
    st.currentIndex = 0;
    r.update();
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(pushState).not.toHaveBeenCalled();
    st.currentIndex = 1;
    loc.search = "?view=playlist&path=a&track=a%2F1.mp3";
    r.update();
    expect(replaceState).toHaveBeenCalledTimes(2);
  });
  it("first update replaces entry; later view change pushes with _i", () => {
    const r = createRouter(hooks());
    r.restore();
    r.update();
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(pushState).not.toHaveBeenCalled();
    st.currentPath = "movies";
    r.update();
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(pushState.mock.calls[0][0]._i).toBe(1);
  });
});

