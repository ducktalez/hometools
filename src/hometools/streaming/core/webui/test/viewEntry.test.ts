import { describe, it, expect, vi, afterEach } from "vitest";
import { installState, item } from "./helpers";
import { applyHeaderState, enterTrackListView, enterFolderGridView, catalogStateOpts, type ViewHooks } from "../src/viewEntry";

describe("catalogStateOpts", () => {
  const esc = (s: unknown) => String(s).replace(/</g, "&lt;");
  it("loading: default text + count, search disabled", () => {
    const o = catalogStateOpts("loading", undefined, esc);
    expect(o.trackCount).toBe("Loading\u2026");
    expect(o.contentHtml).toContain("Loading library\u2026");
    expect(o.disableSearch).toBe(true);
  });
  it("error: escapes detail", () => {
    const o = catalogStateOpts("error", "<b>x", esc);
    expect(o.trackCount).toBe("Library unavailable");
    expect(o.contentHtml).toContain("&lt;b>x");
  });
  it("error: default text", () => {
    expect(catalogStateOpts("error", "", esc).contentHtml).toContain("Library could not be loaded.");
  });
});

afterEach(() => vi.unstubAllGlobals());

function el() {
  const cls = new Set<string>();
  return {
    cls,
    textContent: "",
    innerHTML: "",
    value: "x",
    currentSrc: "",
    classList: {
      add: (...c: string[]) => c.forEach((x) => cls.add(x)),
      remove: (...c: string[]) => c.forEach((x) => cls.delete(x)),
      toggle: (c: string, on: boolean) => (on ? cls.add(c) : cls.delete(c)),
    },
  };
}

function setup(recent: { hidden: boolean } | null = { hidden: false }) {
  const dom = {
    backBtn: el(), folderGrid: el(), trackView: el(),
    filterBar: el(), playerBar: el(), trackCount: el(), searchInput: el(), player: el(),
  };
  const calls: string[] = [];
  const crumbs: any[] = [];
  const h = {
    dom,
    rootLabel: "Orig",
    renderBreadcrumb: (loc: unknown) => (calls.push("crumb"), crumbs.push(loc)),
    applyViewMode: () => calls.push("viewMode"),
    initGlobalSearch: () => calls.push("initSearch"),
    hideGlobalSearch: () => calls.push("hideSearch"),
    initFilterBarScrollReveal: () => calls.push("scroll"),
    applyFilter: () => calls.push("filter"),
    routerUpdate: () => calls.push("router"),
  };
  vi.stubGlobal("document", { getElementById: (id: string) => (id === "recent-section" ? recent : null) });
  return { dom, calls, crumbs, h: h as unknown as ViewHooks, recent };
}

describe("applyHeaderState", () => {
  it("location: opts.title > currentPath > root", () => {
    const s = installState({ allItems: [item("a")] });
    const t = setup();
    applyHeaderState({ title: "T" }, t.h);
    expect(t.crumbs[0].crumbs.map((c: { label: string }) => c.label)).toEqual(["Orig", "T"]);
    s.currentPath = "A/B";
    applyHeaderState({}, t.h);
    expect(t.crumbs[1].crumbs.map((c: { label: string }) => c.label)).toEqual(["Orig", "A", "B"]);
    s.currentPath = "";
    applyHeaderState(null, t.h);
    expect(t.crumbs[2].crumbs.map((c: { label: string }) => c.label)).toEqual(["Orig"]);
  });
  it("up button disabled only at root, refreshes breadcrumb + view toggle", () => {
    const s = installState({ allItems: [item("a")] });
    const t = setup();
    applyHeaderState({}, t.h);
    expect(t.dom.backBtn.cls.has("disabled")).toBe(true);
    s.currentPath = "A";
    applyHeaderState({}, t.h);
    expect(t.dom.backBtn.cls.has("disabled")).toBe(false);
    expect(t.calls.slice(0, 3)).toEqual(["crumb", "viewMode", "initSearch"]);
  });
  it("search hidden when catalog empty or disableSearch", () => {
    installState({ allItems: [] });
    const t = setup();
    applyHeaderState({}, t.h);
    expect(t.calls).toContain("hideSearch");
    installState({ allItems: [item("a")] });
    const t2 = setup();
    applyHeaderState({ disableSearch: true }, t2.h);
    expect(t2.calls).toContain("hideSearch");
    expect(t2.calls).not.toContain("initSearch");
  });
});

describe("enterTrackListView", () => {
  it("shows track view, hides grid + recent strip, resets filter box, keeps search shown", () => {
    const s = installState({ allItems: [item("a")], currentIndex: 5 });
    const t = setup();
    enterTrackListView({ resetIndex: true, trackCount: "3 tracks" }, t.h);
    expect(t.dom.folderGrid.cls.has("view-hidden")).toBe(true);
    expect(t.dom.trackView.cls.has("view-hidden")).toBe(false);
    expect(t.dom.filterBar.cls.has("fb-scroll-hidden")).toBe(false);
    expect(t.dom.playerBar.cls.has("view-hidden")).toBe(false);
    expect(t.recent!.hidden).toBe(true);
    expect(t.dom.searchInput.value).toBe("");
    expect(s.currentIndex).toBe(-1);
    expect(t.dom.trackCount.textContent).toBe("3 tracks");
    expect(t.calls).not.toContain("hideSearch");
    expect(t.calls.slice(-4)).toEqual(["scroll", "viewMode", "filter", "router"]);
  });
  it("search results use the same filter bar and filter step; no recent section is fine", () => {
    installState();
    const t = setup(null);
    t.dom.filterBar.classList.add("view-hidden", "fb-scroll-hidden");
    enterTrackListView({ isSearch: true }, t.h);
    expect(t.calls).toContain("filter");
    expect(t.dom.filterBar.cls.size).toBe(0);
  });
  it("leaves search mode, except for the search result view itself", () => {
    const s = installState({ globalSearchActive: true });
    enterTrackListView({ isSearch: true }, setup().h);
    expect(s.globalSearchActive).toBe(true);
    enterTrackListView({}, setup().h);
    expect(s.globalSearchActive).toBe(false);
  });
});

describe("enterFolderGridView", () => {
  it("back disabled at root by default; grid shown, track view + filter bar hidden", () => {
    installState({ currentPath: "" });
    const t = setup();
    enterFolderGridView({ trackCount: "2 folders", contentHtml: "<x/>" }, t.h);
    expect(t.dom.backBtn.cls.has("disabled")).toBe(true);
    expect(t.dom.folderGrid.cls.has("view-hidden")).toBe(false);
    expect(t.dom.trackView.cls.has("view-hidden")).toBe(true);
    expect(t.dom.filterBar.cls.has("view-hidden")).toBe(true);
    expect(t.dom.trackCount.textContent).toBe("2 folders");
    expect(t.dom.folderGrid.innerHTML).toBe("<x/>");
    expect(t.calls[t.calls.length - 1]).toBe("router");
  });
  it("back enabled in subfolder unless overridden; player bar never hidden", () => {
    installState({ currentPath: "A" });
    const t = setup();
    enterFolderGridView({}, t.h);
    expect(t.dom.backBtn.cls.has("disabled")).toBe(false);
    expect(t.dom.playerBar.cls.has("view-hidden")).toBe(false);
  });
});

