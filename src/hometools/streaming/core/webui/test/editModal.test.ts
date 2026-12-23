import { describe, it, expect, vi, afterEach } from "vitest";
import { installState, item } from "./helpers";
import { openEditModal, submitEditModal } from "../src/editModal";
import type { EditModalHooks } from "../src/editModal";

afterEach(() => vi.unstubAllGlobals());

function hooks(over: Partial<EditModalHooks> = {}): EditModalHooks {
  return {
    metadataEditEnabled: true,
    ratingWriteEnabled: false,
    icStarFilled: "F",
    icStarEmpty: "E",
    toast: vi.fn(),
    applyFilter: vi.fn(),
    renderPlayerRating: vi.fn(),
    rebuildShuffleQueue: vi.fn(),
    setPlayerText: vi.fn(),
    saveCatalogCache: vi.fn(),
    renameFile: vi.fn(() => Promise.resolve("A/new.mp3")),
    ...over,
  };
}

/** Inputs keyed by field; every field exists. */
function fakeDom() {
  const inputs: Record<string, { value: string; focus(): void }> = {};
  let open = false;
  vi.stubGlobal("document", {
    getElementById: (id: string) => {
      if (id === "edit-modal-backdrop") return { setAttribute: () => (open = false), removeAttribute: () => (open = true) };
      const m = /^edit-modal-(\w+)-input$/.exec(id);
      return m ? (inputs[m[1]] ||= { value: "", focus: vi.fn() }) : null;
    },
    body: { classList: { remove: vi.fn(), add: vi.fn() } },
  });
  return { inputs, isOpen: () => open };
}

function stubFetch(res: object) {
  const f = vi.fn((_u: string, _o: { body: string }) => Promise.resolve({ ok: true, json: () => Promise.resolve(res) }));
  vi.stubGlobal("fetch", f);
  return f;
}

function start() {
  const a = item("A/old.mp3", { title: "old", artist: "Art", bpm: 120 });
  const s = installState({ allItems: [a], filteredItems: [a], currentIndex: 0 });
  return { a, s, dom: fakeDom() };
}

describe("edit modal", () => {
  it("prefills all fields, filename without extension", () => {
    const { a, dom } = start();
    openEditModal(a, hooks());
    expect(dom.isOpen()).toBe(true);
    expect(dom.inputs.title.value).toBe("old");
    expect(dom.inputs.bpm.value).toBe("120");
    expect(dom.inputs.name.value).toBe("old");
    expect(dom.inputs.album.value).toBe("");
  });

  it("sends changed fields only, updates items and player text", async () => {
    const { a, s, dom } = start();
    const f = stubFetch({ ok: true });
    const h = hooks();
    openEditModal(a, h);
    dom.inputs.title.value = " New ";
    dom.inputs.genre.value = "Rock";
    await submitEditModal(h);
    expect(f).toHaveBeenCalledTimes(1);
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ path: "A/old.mp3", title: "New", genre: "Rock" });
    expect(s.allItems[0].title).toBe("New");
    expect(h.setPlayerText).toHaveBeenCalledWith("New", "Art");
    expect(h.renameFile).not.toHaveBeenCalled();
    expect(h.saveCatalogCache).toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith("Gespeichert");
    expect(dom.isOpen()).toBe(false);
  });

  it("filename change renames with original extension", async () => {
    const { a, dom } = start();
    const h = hooks();
    openEditModal(a, h);
    dom.inputs.name.value = "new";
    await submitEditModal(h);
    expect(h.renameFile).toHaveBeenCalledWith("A/old.mp3", "new.mp3");
  });

  it("server error: toast, dialog stays open, file not renamed", async () => {
    const { a, s, dom } = start();
    stubFetch({ ok: false });
    const h = hooks();
    openEditModal(a, h);
    dom.inputs.title.value = "x";
    dom.inputs.name.value = "new";
    await submitEditModal(h);
    expect(s.allItems[0].title).toBe("old");
    expect(h.toast).toHaveBeenCalledWith("Fehler beim Speichern");
    expect(h.renameFile).not.toHaveBeenCalled();
    expect(dom.isOpen()).toBe(true);
  });

  it("unchanged or invalid input: no request", async () => {
    const { a, dom } = start();
    const f = stubFetch({ ok: true });
    const h = hooks();
    openEditModal(a, h);
    await submitEditModal(h);
    expect(dom.isOpen()).toBe(false);
    vi.mocked(h.toast).mockClear();
    openEditModal(a, h);
    dom.inputs.bpm.value = "schnell";
    await submitEditModal(h);
    dom.inputs.bpm.value = "120";
    dom.inputs.title.value = "";
    await submitEditModal(h);
    expect(f).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledTimes(2);
    expect(dom.isOpen()).toBe(true);
  });
});
