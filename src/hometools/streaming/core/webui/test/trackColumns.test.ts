import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { item } from "./helpers";
import {
  availableColumns, chosenColumns, columnById, columnText, compareByColumn, extensionOf, fitColumns, moveColumn, nextSort, parseSort,
  resetColumns, selectedColumnIds, setColumnSelected, tableHeaderHtml, TRACK_COLUMNS,
} from "../src/trackColumns";
import { columnPickerHtml } from "../src/columnPicker";

let store: Record<string, string>;
beforeEach(() => {
  store = {};
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => (store[k] = v),
    removeItem: (k: string) => delete store[k],
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("column choice", () => {
  it("length shown by default for both media types", () => {
    expect(selectedColumnIds(false)).toContain("duration");
    expect(selectedColumnIds(true)).toContain("duration");
  });
  it("add/remove/reset persist; title can not be removed", () => {
    setColumnSelected("added", true, false);
    setColumnSelected("genre", false, false);
    setColumnSelected("title", false, false);
    const ids = selectedColumnIds(false);
    expect(ids).toContain("added");
    expect(ids).not.toContain("genre");
    expect(ids[0]).toBe("title");
    resetColumns();
    expect(selectedColumnIds(false)).toContain("genre");
  });
  it("corrupt storage -> defaults", () => {
    store["ht-columns"] = "{";
    expect(selectedColumnIds(false)).toContain("album");
  });
  it("media-specific columns", () => {
    expect(availableColumns(true).map((c) => c.id)).not.toContain("album");
    expect(availableColumns(false).map((c) => c.id)).not.toContain("episode");
  });
  it("filename column joins in edit mode", () => {
    expect(chosenColumns(false, false).map((c) => c.id)).not.toContain("filename");
    expect(chosenColumns(false, true).map((c) => c.id)).toContain("filename");
  });
  it("picker: all columns, title locked, defaults checked", () => {
    const h = columnPickerHtml({ isVideo: false, table: true, icGrip: "G" });
    expect(h).toContain('data-col="title" checked disabled');
    expect(h).toContain('data-col="duration" checked>');
    expect(h).not.toContain("column-picker-hint");
    expect(h.match(/column-grip/g)).toHaveLength(selectedColumnIds(false).length);
    expect(h).toContain('data-col="added">');
    expect(h).toContain('data-col="samplerate">');
    expect(h).not.toContain('data-col="episode"');
    expect(columnPickerHtml({ isVideo: true, table: true, icGrip: "G" })).toContain('data-col="episode"');
  });
});

describe("column order", () => {
  const order = () => selectedColumnIds(false);
  it("new column goes to the end; stored order is kept", () => {
    setColumnSelected("added", true, false);
    expect(order().slice(-1)).toEqual(["added"]);
    expect(chosenColumns(false, false).map((c) => c.id)).toEqual(order());
  });
  it("move before/after, title movable, reset restores", () => {
    store["ht-columns"] = JSON.stringify(["title", "artist", "album"]);
    moveColumn("album", "artist", false, false);
    expect(order()).toEqual(["title", "album", "artist"]);
    moveColumn("title", "artist", true, false);
    expect(order()).toEqual(["album", "artist", "title"]);
    resetColumns();
    expect(order()[0]).toBe("title");
  });
  it("unchosen column can not be moved; target filename (auto) = after title", () => {
    store["ht-columns"] = JSON.stringify(["title", "artist", "album"]);
    moveColumn("filename", "album", true, false);
    expect(order()).toEqual(["title", "artist", "album"]);
    moveColumn("album", "filename", true, false);
    expect(order()).toEqual(["title", "album", "artist"]);
  });
  it("unknown and duplicate ids ignored, missing title added", () => {
    store["ht-columns"] = JSON.stringify(["album", "nope", "album", "artist"]);
    expect(order()).toEqual(["title", "album", "artist"]);
  });
  it("auto filename sits next to title", () => {
    store["ht-columns"] = JSON.stringify(["artist", "title", "album"]);
    expect(chosenColumns(false, true).map((c) => c.id)).toEqual(["artist", "title", "filename", "album"]);
  });
  it("picker lists chosen columns in order; hint in detail view", () => {
    store["ht-columns"] = JSON.stringify(["album", "title"]);
    const h = columnPickerHtml({ isVideo: false, table: false, icGrip: "G" });
    expect(h.indexOf('data-col="album"')).toBeLessThan(h.indexOf('data-col="title"'));
    expect(h).toContain("column-picker-hint");
  });
});

describe("fitColumns", () => {
  it("drops by priority, never the title", () => {
    const cols = chosenColumns(false, false);
    expect(fitColumns(cols, 0)).toEqual(cols);
    expect(fitColumns(cols, 5000)).toEqual(cols);
    expect(fitColumns(cols, 560).map((c) => c.id)).not.toContain("genre");
    expect(fitColumns(cols, 10).map((c) => c.id)).toEqual(["title"]);
  });
});

describe("cell text", () => {
  const text = (id: string, o: object) => columnText(columnById(id)!, item("Rock/x.flac", o));
  it("formats", () => {
    expect(text("ext", {})).toBe("FLAC");
    expect(text("folder", {})).toContain("Rock");
    expect(text("samplerate", { sample_rate: 44100 })).toBe("44,1\u00a0kHz");
    expect(text("bitrate", { bitrate: 320 })).toBe("320\u00a0kbps");
  });
  it("missing values never print undefined/NaN", () => {
    TRACK_COLUMNS.filter((c) => !c.html).forEach((c) =>
      expect(columnText(c, { relative_path: "x", title: "" } as unknown as CatalogItem)).not.toMatch(/undefined|NaN|null/)
    );
  });
  it("extensionOf ignores dots in folders", () => expect(extensionOf("a.b/c")).toBe(""));
});

describe("sorting", () => {
  it("header cycle", () => {
    expect(nextSort("custom", "album", true)).toBe("album");
    expect(nextSort("album", "album", true)).toBe("album:desc");
    expect(nextSort("album:desc", "album", true)).toBe("custom");
    expect(nextSort("album:desc", "album", false)).toBe("album");
    expect(parseSort("album:desc")).toEqual({ id: "album", desc: true });
  });
  it("empty values last in both directions, numbers numeric", () => {
    const c = columnById("bpm")!;
    const l = [item("a", { bpm: 0 }), item("b", { bpm: 90 }), item("c", { bpm: 120 })];
    const order = (desc: boolean) =>
      l.slice().sort((x, y) => compareByColumn(c, desc, x, y)).map((t) => t.relative_path).join("");
    expect(order(false)).toBe("bca");
    expect(order(true)).toBe("cba");
  });
});

describe("tableHeaderHtml", () => {
  const o = { isVideo: false, sort: "artist:desc", icChevron: "^" };
  it("marks sort column, all columns draggable", () => {
    const h = tableHeaderHtml(chosenColumns(false, false), o);
    expect(h).toContain('is-sorted is-desc" data-col-id="artist" data-sort="artist"');
    expect(h.match(/th-dir/g)).toHaveLength(1);
    expect(h.match(/data-col-id/g)).toHaveLength(chosenColumns(false, false).length);
  });
});
