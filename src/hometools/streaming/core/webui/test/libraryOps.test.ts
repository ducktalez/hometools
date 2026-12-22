import { describe, it, expect, vi, afterEach } from "vitest";
import { installState, item } from "./helpers";
import { removeGoneTrack, moveFileToFolder, deleteDuplicateFile, deleteTrackFromList } from "../src/libraryOps";
import type { LibraryOpsHooks } from "../src/libraryOps";

import { clearLocallyDeleted, clearPlaceholders, hasPlaceholders, locallyDeletedPaths, withPlaceholders } from "../src/removedItems";

afterEach(() => {
  vi.unstubAllGlobals();
  clearLocallyDeleted();
  clearPlaceholders();
});

function hooks(over: Partial<LibraryOpsHooks> = {}): LibraryOpsHooks {
  return {
    toast: vi.fn(),
    invalidateCaches: vi.fn(),
    saveCatalogCache: vi.fn(),
    refreshView: vi.fn(),
    playTrack: vi.fn(),
    progressRelPath: vi.fn(() => ""),
    showPausedIcon: vi.fn(),
    reopenDupePanel: vi.fn(),
    ...over,
  };
}

function stubDelete(ok = true) {
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("document", { getElementById: () => null });
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve({ ok, json: () => Promise.resolve(ok ? { ok: true } : { ok: false, detail: "nope" }) }))
  );
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("deleteDuplicateFile", () => {
  const [a, b, c, d] = ["1/a", "2/a", "1/b", "2/b"].map((p) => item(p));
  const dupes = (currentIndex: number) =>
    installState({
      allItems: [a, b, c, d],
      playlistItems: [a, b, c, d],
      filteredItems: [a, b, c, d],
      inPlaylist: true,
      currentPlaylistId: "__duplicates__",
      currentIndex,
    });

  it("refreshes the open view before reopening the panel", async () => {
    const s = dupes(2);
    stubDelete();
    const order: string[] = [];
    const h = hooks({ refreshView: vi.fn(() => order.push("view")) as never, reopenDupePanel: vi.fn(() => order.push("panel")) as never });
    deleteDuplicateFile(0, h);
    await settle();
    expect(s.allItems).toEqual([b, c, d]);
    expect(order).toEqual(["view", "panel"]);
    expect(h.playTrack).not.toHaveBeenCalled();
  });
  it("playing file deleted: continues after the dissolved group", async () => {
    const s = dupes(0);
    stubDelete();
    const h = hooks({
      refreshView: vi.fn(() => {
        s.filteredItems = [c, d];
        s.currentIndex = -1;
      }),
    });
    deleteDuplicateFile(0, h);
    await settle();
    expect(h.playTrack).toHaveBeenCalledWith(0);
  });
  it("server error: nothing removed, path not marked deleted", async () => {
    const s = dupes(-1);
    stubDelete(false);
    const h = hooks();
    deleteDuplicateFile(0, h);
    await settle();
    expect(s.allItems).toHaveLength(4);
    expect(h.refreshView).not.toHaveBeenCalled();
    expect(locallyDeletedPaths).toEqual({});
    expect(hasPlaceholders()).toBe(false);
  });
});

describe("deleteTrackFromList", () => {
  it("refreshes the open view, never plays when another track is running", async () => {
    const [a, b] = [item("a"), item("b")];
    const s = installState({ allItems: [a, b], playlistItems: [a, b], filteredItems: [a, b], inPlaylist: true, currentIndex: 1 });
    stubDelete();
    const h = hooks();
    deleteTrackFromList(0, h);
    await settle();
    expect(s.playlistItems).toEqual([b]);
    expect(locallyDeletedPaths).toEqual({ a: true });
    expect(withPlaceholders(s.playlistItems)).toEqual([{ ...a, _removed: "deleted" }, b]);
    expect(h.refreshView).toHaveBeenCalledTimes(1);
    expect(h.playTrack).not.toHaveBeenCalled();
  });
});

describe("removeGoneTrack", () => {
  it("removes from all/playlist, advances when it was playing", () => {
    const a = item("x/a.mp3");
    const b = item("x/b.mp3");
    const s = installState({ allItems: [a, b], playlistItems: [a, b], filteredItems: [b], inPlaylist: true, currentIndex: 0 });
    const h = hooks({ progressRelPath: () => "x/a.mp3" });
    removeGoneTrack("x/a.mp3", h);
    expect(s.allItems).toEqual([b]);
    expect(s.playlistItems).toEqual([b]);
    expect(h.invalidateCaches).toHaveBeenCalled();
    expect(h.showPausedIcon).toHaveBeenCalled();
    expect(h.refreshView).toHaveBeenCalled();
    expect(h.playTrack).toHaveBeenCalledWith(0);
  });
  it("folder grid open: playing list shrinks, current track keeps its index by path", () => {
    const [a, b] = [item("a.mp3"), item("b.mp3")];
    const s = installState({ allItems: [a, b], filteredItems: [a, b], currentIndex: 1, inPlaylist: false });
    const h = hooks();
    removeGoneTrack("a.mp3", h);
    expect(h.refreshView).toHaveBeenCalled();
    expect(s.filteredItems).toEqual([b]);
    expect(s.currentIndex).toBe(0);
  });
});

describe("moveFileToFolder", () => {
  it("same folder -> toast only, no fetch", () => {
    installState({ filteredItems: [item("A/x.mp3")] });
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const h = hooks();
    moveFileToFolder(0, "A", h);
    expect(h.toast).toHaveBeenCalledWith("Datei ist bereits in diesem Ordner");
    expect(f).not.toHaveBeenCalled();
  });
  it("success updates allItems path + stream_url + artist", async () => {
    const t = item("A/x.mp3", { stream_url: "/s?p=" + encodeURIComponent("A/x.mp3") } as never);
    const s = installState({ allItems: [t], filteredItems: [t] });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, new_path: "B/x.mp3" }) }))
    );
    const h = hooks();
    moveFileToFolder(0, "B", h);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.allItems[0].relative_path).toBe("B/x.mp3");
    expect(String(s.allItems[0].stream_url)).toContain(encodeURIComponent("B/x.mp3"));
    expect(s.allItems[0].artist).toBe("B");
    expect(h.toast).toHaveBeenCalledWith("Verschoben nach B");
  });
});

