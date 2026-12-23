import { describe, it, expect, vi, afterEach } from "vitest";
import { installState, item } from "./helpers";
import { saveInlineTableEdit, normalizeCellText, fileExt, editValue } from "../src/inlineEdit";

afterEach(() => vi.unstubAllGlobals());

function cell(over: Record<string, string> = {}, text = "  New   title ") {
  return { dataset: { field: "title", relativePath: "a.mp3", ...over } as Record<string, string | undefined>, textContent: text };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("normalizeCellText", () => {
  it("collapses whitespace", () => expect(normalizeCellText("  a \n b  ")).toBe("a b"));
  it("null -> empty", () => expect(normalizeCellText(null)).toBe(""));
});

describe("saveInlineTableEdit", () => {
  const h = () => ({ toast: vi.fn() });

  it("cancel / unchanged reverts to old value without fetch", () => {
    const t = item("a.mp3", { title: "Old" });
    installState({ filteredItems: [t] });
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const c = cell({ cancelled: "1" });
    saveInlineTableEdit(c as never, h());
    expect(c.textContent).toBe("Old");
    expect(c.dataset.cancelled).toBeUndefined();
    const c2 = cell({}, "Old");
    saveInlineTableEdit(c2 as never, h());
    expect(f).not.toHaveBeenCalled();
  });

  it("empty value reverts and toasts", () => {
    installState({ filteredItems: [item("a.mp3", { title: "Old" })] });
    const hh = h();
    const c = cell({}, "   ");
    saveInlineTableEdit(c as never, hh);
    expect(c.textContent).toBe("Old");
    expect(hh.toast).toHaveBeenCalledWith("Feld darf nicht leer sein");
  });

  it("success: posts payload, updates item + cell", async () => {
    const s = installState({ filteredItems: [item("a.mp3", { title: "Old" })] });
    const f = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) }));
    vi.stubGlobal("fetch", f);
    const hh = { ...h(), onTagsSaved: vi.fn() };
    const c = cell();
    saveInlineTableEdit(c as never, hh);
    await flush();
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body)).toEqual({ path: "a.mp3", title: "New title" });
    expect(s.filteredItems[0].title).toBe("New title");
    expect(hh.onTagsSaved).toHaveBeenCalledWith("a.mp3");
    expect(c.textContent).toBe("New title");
    expect(hh.toast).toHaveBeenCalledWith("Gespeichert");
  });

  it("optional field may be emptied", async () => {
    const s = installState({ filteredItems: [item("a.mp3", { genre: "Rock" } as never)] });
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, item: { genre: "" } }) })));
    const c = cell({ field: "genre" }, "  ");
    saveInlineTableEdit(c as never, h());
    await flush();
    expect(s.filteredItems[0].genre).toBe("");
    expect(c.textContent).toBe("");
  });

  it("invalid year reverts without fetch", () => {
    installState({ filteredItems: [item("a.mp3", { year: "1999" } as never)] });
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const hh = h();
    const c = cell({ field: "year" }, "abc");
    saveInlineTableEdit(c as never, hh);
    expect(c.textContent).toBe("1999");
    expect(f).not.toHaveBeenCalled();
    expect(hh.toast).toHaveBeenCalled();
  });

  it("server error reverts", async () => {
    installState({ filteredItems: [item("a.mp3", { title: "Old" })] });
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false })));
    const hh = h();
    const c = cell();
    saveInlineTableEdit(c as never, hh);
    await flush();
    expect(c.textContent).toBe("Old");
    expect(hh.toast).toHaveBeenCalledWith("Fehler beim Speichern");
  });

  it("name field: unchanged stem -> no rename", () => {
    installState({ filteredItems: [item("A/song.mp3", { title: "Tag" })] });
    const renameFile = vi.fn();
    const c = cell({ field: "name", relativePath: "A/song.mp3" }, "song");
    saveInlineTableEdit(c as never, { ...h(), renameFile });
    expect(renameFile).not.toHaveBeenCalled();
    expect(c.textContent).toBe("song");
  });

  it("name field: renames with original extension, never writes title tag", async () => {
    installState({ filteredItems: [item("A/song.mp3", { title: "Tag" })] });
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const renameFile = vi.fn(() => Promise.resolve("A/new name.mp3"));
    const c = cell({ field: "name", relativePath: "A/song.mp3" }, " new  name ");
    saveInlineTableEdit(c as never, { ...h(), renameFile });
    await flush();
    expect(renameFile).toHaveBeenCalledWith("A/song.mp3", "new name.mp3");
    expect(f).not.toHaveBeenCalled();
    expect(c.textContent).toBe("new name");
  });

  it("name field: failed rename reverts to old stem", async () => {
    installState({ filteredItems: [item("A/song.mp3")] });
    const c = cell({ field: "name", relativePath: "A/song.mp3" }, "x");
    saveInlineTableEdit(c as never, { ...h(), renameFile: vi.fn(() => Promise.resolve(null)) });
    await flush();
    expect(c.textContent).toBe("song");
  });
});

describe("fileExt / editValue", () => {
  it("ext incl dot", () => {
    expect(fileExt("A/b.c/song.MP3")).toBe(".MP3");
    expect(fileExt("A/noext")).toBe("");
  });
  it("name = stem, other = tag", () => {
    expect(editValue("name", undefined, "A/song.mp3")).toBe("song");
    expect(editValue("artist", { artist: "X" }, "A/song.mp3")).toBe("X");
  });
});

