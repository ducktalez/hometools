import { describe, it, expect, beforeEach } from "vitest";
import { installState, item } from "./helpers";
import {
  clearLocallyDeleted, clearPlaceholders, forgetRemoved, hasPlaceholders, locallyDeletedPaths,
  preparePlaceholder, resumeIndex, updateResumeIndex, withPlaceholders,
} from "../src/removedItems";
import { applyLocalMutations } from "../src/catalogCache";
import { nextIndex, prevIndex } from "../src/shuffle";
import { trackRowHtml, type TrackRowCtx } from "../src/trackRows";
import { buildRealIdxMap } from "../src/trackRenderWindow";
import { refreshCurrentView, type ViewRefreshHooks } from "../src/viewRefresh";

const [a, b, c, d] = ["a", "b", "c", "d"].map((p) => item(p));
const show = (xs: CatalogItem[]) => xs.map((x) => ((x as { _removed?: string })._removed ? "-" : "") + x.relative_path);
const open = (items = [a, b, c, d]) =>
  installState({ allItems: items, playlistItems: items, filteredItems: items, inPlaylist: true, currentPlaylistId: "pl" });

beforeEach(() => {
  clearPlaceholders();
  clearLocallyDeleted();
});

describe("withPlaceholders", () => {
  it("keeps positions, also for neighbours removed in any order", () => {
    open();
    const s = window.htState as unknown as { playlistItems: CatalogItem[] };
    preparePlaceholder(c)("deleted");
    s.playlistItems = [a, b, d];
    preparePlaceholder(b)("moved", "x/b");
    s.playlistItems = [a, d];
    preparePlaceholder(a)("deleted");
    s.playlistItems = [d];
    expect(show(withPlaceholders([d]))).toEqual(["-a", "-b", "-c", "d"]);
  });
  it("stale index or new location does not add the file a second time", () => {
    open();
    preparePlaceholder(b)("moved", "x/b");
    expect(show(withPlaceholders([a, b, item("x/b"), c]))).toEqual(["a", "-b", "c"]);
  });
  it("belongs to one list only and ends with it", () => {
    const s = open();
    preparePlaceholder(b)("deleted");
    s.currentPlaylistId = "other";
    expect(show(withPlaceholders([a]))).toEqual(["a"]);
    s.currentPlaylistId = "pl";
    expect(hasPlaceholders()).toBe(true);
    clearPlaceholders();
    expect(show(withPlaceholders([a]))).toEqual(["a"]);
  });
  it("view changed while the request ran: no placeholder", () => {
    const s = open();
    const add = preparePlaceholder(b);
    s.inPlaylist = false;
    add("deleted");
    s.inPlaylist = true;
    expect(hasPlaceholders()).toBe(false);
  });
  it("file back at the path: mark and placeholder gone", () => {
    open();
    locallyDeletedPaths.b = true;
    preparePlaceholder(b)("deleted");
    forgetRemoved("b");
    expect(hasPlaceholders()).toBe(false);
    expect(locallyDeletedPaths).toEqual({});
  });
});

it("marks filter a stale catalog response", () => {
  locallyDeletedPaths.b = true;
  expect(show(applyLocalMutations([a, b], locallyDeletedPaths))).toEqual(["a"]);
});

it("playing track removed: next/prev go on around it", () => {
  const s = open([a, c, d]);
  updateResumeIndex([a, { ...b, _removed: "moved" }, c, d], "b");
  expect(resumeIndex()).toBe(1);
  expect(nextIndex()).toBe(1);
  expect(prevIndex()).toBe(0);
  s.currentIndex = 1;
  expect(nextIndex()).toBe(2);
});

it("row: label, no index, no buttons", () => {
  const ctx = { escHtml: String, showOrig: false, filePlaceholder: "" } as unknown as TrackRowCtx;
  const html = trackRowHtml({ ...b, _removed: "deleted" }, -1, ctx);
  expect(html).toContain("gel\u00f6scht");
  expect(html).not.toMatch(/data-index|<button/);
  expect(buildRealIdxMap([{}, { _removed: "deleted" }, {}])).toEqual([0, -1, 1]);
});

it("refresh: dissolved duplicate pair keeps its survivor, emptied folder stays open", () => {
  const s = open([a, b]);
  s.currentPlaylistId = "__duplicates__";
  preparePlaceholder(a)("deleted");
  s.allItems = [b];
  let folderViews = 0;
  const h = {
    showFolderView: () => folderViews++, folderItems: () => [], duplicates: () => ({ groups: 0, items: [] }),
    setTitle: () => {}, computeFiltered: () => s.playlistItems, applyFilter: () => {}, playingPath: () => "",
    renderedRows: () => 0, ensureRenderedTo: () => {},
  } as unknown as ViewRefreshHooks;
  refreshCurrentView(h);
  expect(show(withPlaceholders(s.playlistItems))).toEqual(["-a", "b"]);
  clearPlaceholders();
  s.currentPlaylistId = "";
  preparePlaceholder(b)("deleted");
  s.allItems = [];
  refreshCurrentView(h);
  expect(folderViews).toBe(0);
  expect(show(withPlaceholders(s.playlistItems))).toEqual(["-b"]);
});
