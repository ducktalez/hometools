import { describe, it, expect, vi, afterEach } from "vitest";
import { initApiPaths } from "../src/apiPaths";
import {
  destroySpritePreview,
  hideScrub,
  initSpritePreview,
  loadSpriteData,
  showScrub,
  spriteFrameRect,
  type SpriteMeta,
} from "../src/spritePreview";

afterEach(() => vi.unstubAllGlobals());

const meta: SpriteMeta = { cols: 5, rows: 4, frame_w: 160, frame_h: 90, count: 18, interval: 10 };

describe("spriteFrameRect", () => {
  it("maps time to col/row", () => {
    expect(spriteFrameRect(meta, 0)).toEqual({ sx: 0, sy: 0, sw: 160, sh: 90 });
    expect(spriteFrameRect(meta, 70)).toEqual({ sx: 320, sy: 90, sw: 160, sh: 90 });
  });
  it("clamps to last frame and 0", () => {
    expect(spriteFrameRect(meta, 9999)).toEqual({ sx: 2 * 160, sy: 3 * 90, sw: 160, sh: 90 });
    expect(spriteFrameRect(meta, -5).sx).toBe(0);
  });
});

function setup(video = true) {
  initApiPaths("/api/video/items");
  const drawImage = vi.fn();
  const classes = new Set<string>();
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }) };
  const label = { textContent: "" };
  const box = {
    hidden: true,
    offsetWidth: 0,
    style: {} as Record<string, string>,
    classList: { toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)), remove: (c: string) => classes.delete(c) },
    querySelector: (q: string) => (q === "canvas" ? canvas : label),
    remove: vi.fn(),
  };
  let inserted = false;
  const imgs: Array<{ onload?: () => void; src?: string }> = [];
  const track = {
    querySelector: () => (inserted ? box : null),
    insertAdjacentHTML: () => (inserted = true),
    ownerDocument: {
      defaultView: {
        Image: function (this: { onload?: () => void; src?: string }) {
          imgs.push(this);
        },
      },
    },
  };
  initSpritePreview({ isVideoMode: video, track: track as never });
  return { box, classes, drawImage, label, imgs };
}

async function loadMeta(c: ReturnType<typeof setup>, rel = "S/a.mp4") {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(meta) })));
  loadSpriteData(rel);
  await new Promise((r) => setTimeout(r, 0));
  const img = c.imgs[c.imgs.length - 1];
  img.onload!();
  return img;
}

describe("spritePreview", () => {
  afterEach(() => destroySpritePreview());

  it("before sprite: time label only", () => {
    const c = setup();
    showScrub(50, 100, 200);
    expect(c.box.hidden).toBe(false);
    expect(c.label.textContent).toBe("0:50");
    expect(c.classes.has("has-img")).toBe(false);
  });

  it("after load: sprite frame drawn, hide hides", async () => {
    const c = setup();
    const img = await loadMeta(c);
    expect((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]).toBe("/api/video/sprites?path=S%2Fa.mp4");
    expect(img.src).toBe("/thumb?path=S%2Fa.mp4&size=sprite");
    showScrub(50, 100, 200); // 50s -> idx 5 -> col0,row1
    expect(c.classes.has("has-img")).toBe(true);
    expect(c.drawImage).toHaveBeenCalledWith(img, 0, 90, 160, 90, 0, 0, 160, 90);
    hideScrub();
    expect(c.box.hidden).toBe(true);
  });

  it("new loadSpriteData resets previous sprite", async () => {
    const c = setup();
    await loadMeta(c);
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: false })));
    loadSpriteData("S/b.mp4");
    showScrub(50, 100, 200);
    expect(c.classes.has("has-img")).toBe(false);
  });

  it("audio mode: no fetch, time label still works", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const c = setup(false);
    loadSpriteData("x");
    expect(fetchMock).not.toHaveBeenCalled();
    showScrub(5, 10, 200);
    expect(c.label.textContent).toBe("0:05");
  });
});
