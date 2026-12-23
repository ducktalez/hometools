import { describe, it, expect, vi } from "vitest";
import { env, editEnv, item } from "./helpers";
import { actionById, rowActions, trackMenuItems, TRACK_ACTIONS, type ActionHooks, type ActionEnv } from "../src/trackActions";

const hooks = (over: Partial<ActionHooks> = {}): ActionHooks =>
  ({
    itemNoun: "track",
    downloadState: () => "none",
    downloadTrack: vi.fn(),
    cancelDownload: vi.fn(),
    deleteTrackDownload: vi.fn(),
    isFavorite: () => false,
    queueIndexOf: () => -1,
    ...over,
  }) as unknown as ActionHooks;
const btn = { classList: { contains: () => false } } as unknown as HTMLElement;
const ids = (g: "display" | "edit", e: ActionEnv) => rowActions(g, e).map((a) => a.id);
const menu = (e: ActionEnv, index = 0, h = hooks()) => trackMenuItems(item("a"), index, btn, e, {} as never, h);
const labels = (e: ActionEnv, index = 0, h = hooks()) => menu(e, index, h).map((i) => i.label);

describe("track action registry", () => {
  it("every row button is in the kebab menu too", () => {
    for (const e of [env(), editEnv(), editEnv({ isVideo: true, metadataEdit: false, playlists: false })]) {
      const inRow = [...rowActions("edit", e), ...rowActions("display", e)];
      expect(inRow.length).toBeGreaterThan(0);
      inRow.forEach((a) => expect(labels(e)).toContain(a.label ? a.label(item("a"), hooks()) : a.title));
    }
  });

  it("hidden button stays in the menu", () => {
    const off = env({ display: { active: true, downloads: false, favorites: false, queue: false, playlists: false, reveal: false } });
    expect(ids("display", off)).toEqual([]);
    expect(labels(off)).toEqual(labels(env()));
    expect(labels(off)).toHaveLength(5);
  });

  it("master switch hides all direct buttons, menu unchanged", () => {
    const off = env({ display: { ...env().display, active: false } });
    expect(ids("display", off)).toEqual([]);
    expect(labels(off)).toEqual(labels(env()));
  });

  it("edit actions only in edit mode, under own heading", () => {
    expect(ids("edit", env())).toEqual([]);
    expect(ids("edit", editEnv())).toEqual(["edit", "move", "delete"]);
    const headings = menu(editEnv()).filter((m) => m.heading);
    expect(headings).toHaveLength(1);
    expect(headings[0].label).toBe("Metadaten bearbeiten");
  });

  it("video: delete is the only file tool", () => {
    expect(ids("edit", editEnv({ isVideo: true, metadataEdit: false }))).toEqual(["delete"]);
  });

  it("track outside the list: no index-bound actions", () => {
    const l = labels(editEnv({ manualPlaylist: true }), -1);
    expect(l).not.toContain("Aus Playlist entfernen");
    expect(l.some((x) => x.includes("Papierkorb"))).toBe(false);
    expect(labels(env({ manualPlaylist: true }))).toContain("Aus Playlist entfernen");
  });

  it("labels follow state", () => {
    const h = hooks({ downloadState: () => "ready", isFavorite: () => true, queueIndexOf: () => 2 });
    expect(labels(env(), 0, h).slice(0, 3)).toEqual([
      "Download entfernen", "Aus Favoriten entfernen", "Aus Warteschlange entfernen",
    ]);
  });

  it("download run depends on state", () => {
    const run = (h: ActionHooks) =>
      actionById("download")!.run({ item: item("a", { stream_url: "/s" } as never), index: 0, btn, h });
    const idle = hooks();
    run(idle);
    expect(idle.downloadTrack).toHaveBeenCalledWith("/s", "a", null, expect.objectContaining({ mediaType: "track" }));
    const active = hooks({ downloadState: () => "active" });
    run(active);
    expect(active.cancelDownload).toHaveBeenCalled();
  });

  it("ids unique", () => expect(new Set(TRACK_ACTIONS.map((a) => a.id)).size).toBe(TRACK_ACTIONS.length));
});
