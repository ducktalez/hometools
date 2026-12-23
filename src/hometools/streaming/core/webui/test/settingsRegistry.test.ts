import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { editFlags, setToolFlag, toolFlag, toolFlags, _resetEditSettingsForTest } from "../src/editSettings";
import { displayFlags, setDisplayFlag, _resetDisplaySettingsForTest } from "../src/displaySettings";
import { isBlocked, SETTING_BLOCKS, settingById, settingsMenuHtml, type SettingToggle } from "../src/settingsRegistry";

const audio = { isVideo: false, metadataEdit: true, ratingWrite: true, playlists: true };
const video = { isVideo: true, metadataEdit: false, ratingWrite: false, playlists: false };
const toggle = (id: string) => settingById(id) as SettingToggle;

let store: Record<string, string>;
const reset = () => {
  _resetEditSettingsForTest();
  _resetDisplaySettingsForTest();
};
beforeEach(() => {
  store = {};
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => (store[k] = v),
  });
  reset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  reset();
});

describe("editSettings", () => {
  it("off by default; metadata tool preselected", () => {
    expect(editFlags()).toEqual({ active: false, metadata: true, ratings: false, bpm: false, move: false, remove: false });
  });
  it("survives a page load", () => {
    setToolFlag("active", true);
    setToolFlag("metadata", false);
    reset();
    expect(toolFlags()).toEqual({ active: true, metadata: false });
    expect(editFlags()).toMatchObject({ active: true, metadata: false });
  });
  it("corrupt storage: defaults", () => {
    for (const raw of ["{", "null", "3"]) {
      store["ht-tools"] = raw;
      _resetEditSettingsForTest();
      expect(toolFlag("active")).toBe(false);
    }
  });
});

describe("settings registry", () => {
  it("unique ids; every toggle reads back what it wrote", () => {
    const all = SETTING_BLOCKS.flatMap((b) => b.entries);
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
    all.forEach((e) => {
      if (e.kind !== "toggle") return;
      const before = e.get();
      e.set(!before);
      expect(e.get()).toBe(!before);
    });
  });
  it("menus are separate: display vs library + edit tools", () => {
    const layout = settingsMenuHtml("layout", audio);
    const tools = settingsMenuHtml("tools", audio);
    expect(layout).toContain('id="display-downloads"');
    expect(layout).not.toContain("edit-tools");
    expect(tools).not.toContain("display-");
    const edit = tools.slice(tools.indexOf('id="edit-tools"'));
    ["tools-refresh", "tools-dupe-list", "tool-duplicates"].forEach((id) => {
      expect(tools).toContain('id="' + id + '"');
      expect(edit).not.toContain('id="' + id + '"');
    });
  });
  it("only features of this server", () => {
    const h = settingsMenuHtml("tools", video) + settingsMenuHtml("layout", video);
    ["tool-metadata", "tool-inline-ratings", "tool-bpm-calc", "tool-file-mover", "display-playlists"].forEach((id) =>
      expect(h).not.toContain('id="' + id + '"')
    );
    expect(h).toContain('id="tool-delete"');
  });
  it("children follow the master switch, own choice kept", () => {
    expect(isBlocked(toggle("display-queue"))).toBe(false);
    setDisplayFlag("active", false);
    expect(isBlocked(toggle("display-queue"))).toBe(true);
    expect(isBlocked(toggle("display-active"))).toBe(false);
    expect(displayFlags().queue).toBe(true);
    expect(settingsMenuHtml("layout", audio)).toContain('id="display-queue" checked disabled');
  });
});
