import { describe, it, expect } from "vitest";
import { trackRowHtml, trackRowsHtml, searchFolderRowHtml, type TrackRowCtx } from "../src/trackRows";
import { computeLayout, type LayoutInput } from "../src/trackLayout";
import { env, editEnv } from "./helpers";

const lay = (o: Partial<LayoutInput> = {}) => computeLayout({ env: env(), table: false, width: 0, ...o });
const ctx = (p: Partial<TrackRowCtx> = {}): TrackRowCtx => ({
  escHtml: (s) => String(s).replace(/</g, "&lt;"),
  fmtTime: (n) => "T" + n,
  layout: lay(),
  currentIndex: -1,
  isVideoMode: false,
  bpmMin: 60,
  bpmMax: 200,
  dupePaths: null,
  dupeSafety: null,
  filePlaceholder: "PH",
  ic: {
    folderPlay: "P", dots: "D", bolt: "B", dl: "DL", pin: "PIN", queue: "Q", playlist: "PL",
    folder: "FO", edit: "ED", move: "MV", trash: "TR", bpm: "BPM",
  } as never,
  renderBpmPill: (bpm) => "<bpm:" + bpm + ">",
  renderInlineRating: (_t, editable) => "<rating:" + editable + ">",
  ...p,
});
const item = (o: Record<string, unknown> = {}) =>
  ({ relative_path: "a/b.mp4", title: "T<", stream_url: "/s", duration: 61, ...o }) as never;

describe("trackRowHtml", () => {
  it("missing episode", () => {
    const h = trackRowHtml(item({ _missing: true, season: 1, episode: 2 }), 0, ctx());
    expect(h).toContain("missing-episode");
    expect(h).toContain("S01E02");
    expect(h).toContain("Folge fehlt");
  });
  it("debug filtered", () => {
    const h = trackRowHtml(item({ _debugReason: "why", rating: 5 }), 0, ctx());
    expect(h).toContain("debug-filtered");
    expect(h).toContain("why");
    expect(h).toContain("width:100%");
  });
  it("normal row: numbering, escaping, length, no tools", () => {
    const h = trackRowHtml(item({ bpm: 120 }), 3, ctx({ currentIndex: 3 }));
    expect(h).toContain('track-item active" data-index="3"');
    expect(h).toContain('num-text">4<');
    expect(h).toContain("T&lt;");
    expect(h).toContain('track-duration-cell">T61<');
    expect(h).toContain("<bpm:120>");
    expect(h).toContain("track-kebab-btn");
    expect(h).not.toContain("track-edit-btn");
    expect(h).not.toContain("inline-editable");
  });
  it("same right edge in list and table view", () => {
    const btns = (h: string) => h.match(/data-act="\w+"|track-kebab-btn/g);
    for (const e of [env(), editEnv()]) {
      const rows = trackRowHtml(item(), 0, ctx({ layout: lay({ env: e }) }));
      const table = trackRowHtml(item(), 0, ctx({ layout: lay({ env: e, table: true }) }));
      expect(btns(table)!.length).toBeGreaterThan(4);
      expect(btns(table)).toEqual(btns(rows));
    }
  });
  it("edit mode: tools left of standard actions, fields editable", () => {
    const h = trackRowHtml(item({ artist: "A" }), 0, ctx({ layout: lay({ env: editEnv() }) }));
    expect(h.indexOf('data-act="delete"')).toBeGreaterThan(0);
    expect(h.indexOf('data-act="delete"')).toBeLessThan(h.indexOf('data-act="download"'));
    expect(h).toContain('data-field="title"');
    expect(h).toContain('data-field="artist"');
  });
  it("series label, video: no bpm, no edit", () => {
    const h = trackRowHtml(
      item({ season: 2, episode: 5 }), 0,
      ctx({ isVideoMode: true, layout: lay({ env: editEnv({ isVideo: true, metadataEdit: false, playlists: false }) }) })
    );
    expect(h).toContain("S02E05");
    expect(h).not.toContain('data-act="edit"');
    expect(h).not.toContain('data-act="playlist"');
    expect(h).not.toContain("<bpm");
  });
  it("search result shows folder", () => {
    const h = trackRowHtml(item({ relative_path: "x/y.mp3" }), 0, ctx({ layout: lay({ showFolder: true }) }));
    expect(h).toContain('search-result-folder">x<');
  });
  it("dupe badge safe vs warn", () => {
    const base = { dupePaths: new Set(["a/b.mp4"]), layout: lay({ env: editEnv(), dupes: true }) };
    expect(trackRowHtml(item(), 0, ctx({ ...base, dupeSafety: { "a/b.mp4": true } }))).toContain("track-delete-btn--safe");
    expect(trackRowHtml(item(), 0, ctx({ ...base, dupeSafety: {} }))).toContain("track-delete-btn--warn");
  });
  it("dupe badge without edit mode: mark only", () => {
    const h = trackRowHtml(item(), 0, ctx({ dupePaths: new Set(["a/b.mp4"]), layout: lay({ dupes: true }) }));
    expect(h).toContain("dupe-badge");
    expect(h).not.toContain("track-delete-btn");
  });
  it("table: fields editable only in edit mode", () => {
    const h = trackRowHtml(item({ album: "Alb" }), 0, ctx({ layout: lay({ table: true, env: editEnv() }) }));
    ["title", "name", "artist", "album", "genre"].forEach((f) => expect(h).toContain('data-field="' + f + '"'));
    expect(trackRowHtml(item(), 0, ctx({ layout: lay({ table: true }) }))).not.toContain("inline-editable");
  });
  it("convert badge for non-native ext", () => {
    expect(trackRowHtml(item({ relative_path: "x.avi" }), 0, ctx())).toContain("convert-badge");
  });
});

describe("trackRowsHtml", () => {
  it("uses realIdxMap and range", () => {
    const items = [item({ relative_path: "1.mp4" }), item({ relative_path: "2.mp4" }), item({ relative_path: "3.mp4" })];
    const h = trackRowsHtml(items, [10, 11, 12], 1, 3, ctx());
    expect(h).not.toContain('data-index="10"');
    expect(h).toContain('data-index="11"');
    expect(h).toContain('data-index="12"');
  });
});

describe("search rows", () => {
  const esc = (s: unknown) => String(s);
  it("folder row with parent dir", () => {
    const h = searchFolderRowHtml({ path: "a/b", name: "b", count: 3 }, esc, "PH", "P");
    expect(h).toContain("(3)");
    expect(h).toContain('search-result-folder">a<');
    expect(searchFolderRowHtml({ path: "b", name: "b", count: 1 }, esc, "PH", "P")).not.toContain("search-result-folder");
  });
});
