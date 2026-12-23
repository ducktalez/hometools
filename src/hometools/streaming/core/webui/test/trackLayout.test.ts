import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { env, editEnv, installState } from "./helpers";
import { computeLayout, initTrackLayout, layoutKey, NARROW_PX, trackLayout } from "../src/trackLayout";
import { displayFlags, setDisplayFlag, _resetDisplaySettingsForTest } from "../src/displaySettings";

const tail = (t: string) => Number(/ (\d+)px$/.exec(t)![1]);
const ids = (l: { cols: { id: string }[] }) => l.cols.map((c) => c.id);

describe("computeLayout", () => {
  it("rows: buttons, no columns", () => {
    const l = computeLayout({ env: env(), table: false, width: 1200 });
    expect(l.cols).toEqual([]);
    expect(l.template).toBe("");
    expect(l.displayBtns.map((a) => a.id)).toEqual(["download", "favorite", "queue", "playlist"]);
    expect(l.editTags).toBe(false);
  });
  it("table: one track per column, tail fits all buttons", () => {
    const l = computeLayout({ env: editEnv(), table: true, width: 1920 });
    expect(l.template.replace(/minmax\([^)]*\)/g, "x").split(" ")).toHaveLength(l.cols.length + 3);
    expect(tail(l.template)).toBe((l.displayBtns.length + l.editBtns.length + 1) * 32);
    expect(ids(l)).toContain("filename");
  });
  it("narrow: kebab only", () => {
    const l = computeLayout({ env: editEnv(), table: true, width: NARROW_PX - 1 });
    expect(l.displayBtns.concat(l.editBtns)).toEqual([]);
    expect(l.tailRating).toBe(false);
    expect(tail(l.template)).toBe(32);
  });
  it("stars: rating column if visible, else tools area", () => {
    expect(computeLayout({ env: editEnv(), table: false, width: 1200 }).tailRating).toBe(true);
    const wide = computeLayout({ env: editEnv(), table: true, width: 1920 });
    expect(ids(wide)).toContain("rating");
    expect(wide.tailRating).toBe(false);
    const tight = computeLayout({ env: editEnv(), table: true, width: 740 });
    expect(ids(tight)).not.toContain("rating");
    expect(tight.tailRating).toBe(true);
    expect(tail(tight.template)).toBe(8 * 32 + 92);
  });
  it("video: no tag/name/bpm editing", () => {
    const l = computeLayout({ env: editEnv({ isVideo: true, metadataEdit: false }), table: true, width: 1200 });
    expect([l.editTags, l.editName, l.editBpm, l.editRating]).toEqual([false, false, false, false]);
  });
  it("layoutKey changes with edit mode, view and search", () => {
    const k = (o: object) => layoutKey(computeLayout({ env: env(), table: false, width: 0, ...o }));
    expect(new Set([k({}), k({ env: editEnv() }), k({ table: true }), k({ showFolder: true }), k({ dupes: true })]).size).toBe(5);
  });
  it("duplicate marking works without edit mode, deleting does not", () => {
    const off = computeLayout({ env: env(), table: false, width: 0, dupes: true });
    expect([off.dupes, off.dupeDelete]).toEqual([true, false]);
    expect(computeLayout({ env: editEnv(), table: false, width: 0, dupes: true }).dupeDelete).toBe(true);
    expect(computeLayout({ env: editEnv(), table: false, width: 0 }).dupeDelete).toBe(false);
  });
  it("folder in detail view only if column chosen, or search", () => {
    let table = false;
    let cols = ["title"];
    vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "ht-columns" ? JSON.stringify(cols) : null) });
    const s = installState();
    initTrackLayout({
      isVideo: false, metadataEdit: true, playlists: true, manualPlaylist: () => false, table: () => table, width: () => 0,
    });
    expect(trackLayout().showFolder).toBe(false);
    cols = ["title", "folder"];
    expect(trackLayout().showFolder).toBe(true);
    table = true;
    expect(trackLayout().showFolder).toBe(false);
    s.globalSearchActive = true;
    expect(trackLayout().showFolder).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe("displayFlags", () => {
  let store: Record<string, string>;
  beforeEach(() => {
    store = {};
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => (store[k] = v),
    });
    _resetDisplaySettingsForTest();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    _resetDisplaySettingsForTest();
  });

  it("defaults: all standard buttons, no reveal", () => {
    expect(displayFlags()).toEqual({ active: true, downloads: true, favorites: true, queue: true, playlists: true, reveal: false });
  });
  it("persists changes", () => {
    setDisplayFlag("queue", false);
    _resetDisplaySettingsForTest();
    expect(displayFlags().queue).toBe(false);
  });
  it("migrates old tools toggles once", () => {
    store["ht-tools"] = JSON.stringify({ active: true, downloads: false });
    expect(displayFlags().downloads).toBe(false);
    expect(displayFlags().playlists).toBe(true);
    expect(JSON.parse(store["ht-display"]).downloads).toBe(false);
  });
  it("corrupt storage -> defaults", () => {
    store["ht-display"] = "{";
    expect(displayFlags().downloads).toBe(true);
  });
});
