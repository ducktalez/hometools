import { describe, it, expect } from "vitest";
import {
  activeMoment,
  dragPin,
  hitMoment,
  introOf,
  introSkipTarget,
  lengthLabel,
  markClass,
  markerSpan,
  markerStyle,
  momentRange,
  momentTitle,
  hasMark,
  markNames,
  markRating,
  markScore,
  rankByMark,
  INTRO_RUN_STEP,
} from "../src/player/moments/model";
import { asSpriteMeta, scrubLeft, spriteFrameRect } from "../src/player/scrubPreview";
import { controlsHtml, parseVolume } from "../src/player/controls";
import { seekFraction } from "../src/player/time";
import { keySeekTarget } from "../src/player/seekbar";
import { bubbleHtml, chipHtml, markHtml, pillHtml } from "../src/player/moments/lane";
import { editorHtml } from "../src/player/moments/editor";
import { INTRO_SKIP_KEY, loadIntroSkip, saveIntroSkip } from "../src/player/introSkip";

const icons: Record<string, string> = { skipIntro: "<si/>", image: "<img/>", edit: "<e/>", close: "<x/>", trash: "<t/>" };

describe("moment spans", () => {
  it("dragPin left: start moves, end fixed, clamped", () => {
    const m = { id: 1, t: 10, length: 5 };
    expect(dragPin("left", m, 8, 100)).toEqual({ t: 8, length: 7 });
    expect(dragPin("left", m, 12, 100)).toEqual({ t: 12, length: 3 });
    expect(dragPin("left", m, 20, 100)).toEqual({ t: 15, length: 0 });
    expect(dragPin("left", m, -3, 100)).toEqual({ t: 0, length: 15 });
  });
  it("dragPin left on point: point moves, clamped", () => {
    const p = { id: 1, t: 10 };
    expect(dragPin("left", p, 30, 100)).toEqual({ t: 30, length: 0 });
    expect(dragPin("left", p, 300, 100)).toEqual({ t: 100, length: 0 });
    expect(dragPin("left", p, -1, null)).toEqual({ t: 0, length: 0 });
  });
  it("dragPin right: length, clamped to start..duration", () => {
    const m = { id: 1, t: 10 };
    expect(dragPin("right", m, 25, 100)).toEqual({ t: 10, length: 15 });
    expect(dragPin("right", m, 5, 100)).toEqual({ t: 10, length: 0 });
    expect(dragPin("right", m, 500, 100)).toEqual({ t: 10, length: 90 });
    expect(dragPin("right", m, 500, null)).toEqual({ t: 10, length: 490 });
  });
  it("markerSpan/markerStyle: width only for spans, clipped at end", () => {
    expect(markerSpan({ id: 1, t: 10 }, 100)).toEqual({ left: 10, width: 0 });
    expect(markerSpan({ id: 1, t: 90, length: 30 }, 100)).toEqual({ left: 90, width: 10 });
    expect(markerSpan({ id: 1, t: 1 }, null)).toBeNull();
    expect(markerStyle({ id: 1, t: 10 }, 100)).toBe("left:10.00%");
    expect(markerStyle({ id: 1, t: 10, length: 5 }, 100)).toBe("left:10.00%;width:5.00%");
  });
  it("labels + titles", () => {
    expect(momentRange({ id: 1, t: 75, length: 15 })).toBe("1:15-1:30");
    expect(momentRange({ id: 1, t: 75 })).toBe("1:15");
    expect(lengthLabel({ id: 1, t: 0, length: 15 })).toBe("Länge 0:15");
    expect(lengthLabel({ id: 1, t: 0 })).toBe("Punkt");
    expect(momentTitle({ id: 1, t: 0, length: 30, is_intro: true })).toBe("0:00-0:30 Intro");
    expect(markClass({ id: 1, t: 0, length: 3, is_thumb: true, is_intro: true })).toBe("ht-mom-mark thumb intro span");
  });
  it("hitMoment: point/edge within tol, else shortest containing span", () => {
    const ms = [
      { id: 1, t: 10, length: 50 },
      { id: 2, t: 20, length: 5 },
      { id: 3, t: 40 },
    ];
    expect(hitMoment(ms, 40.5, 1)).toBe(3);
    expect(hitMoment(ms, 22, 1)).toBe(2);
    expect(hitMoment(ms, 30, 1)).toBe(1);
    expect(hitMoment(ms, 59.6, 1)).toBe(1);
    expect(hitMoment(ms, 80, 1)).toBeNull();
    expect(hitMoment([], 1, 1)).toBeNull();
  });
  it("activeMoment: span stays active over its length", () => {
    const ms = [
      { id: 1, t: 10, length: 20 },
      { id: 2, t: 40 },
    ];
    expect(activeMoment(ms, 25)).toBe(1);
    expect(activeMoment(ms, 31)).toBeNull();
    expect(activeMoment(ms, 42)).toBe(2);
  });
});

describe("intro skip", () => {
  const intro = { t: 0, length: 30 };
  it("introOf needs flag + length", () => {
    expect(introOf([{ id: 1, t: 0, is_intro: true }])).toBeNull();
    expect(introOf([{ id: 1, t: 0 }, { id: 2, t: 0, length: 9, is_intro: true }])?.id).toBe(2);
  });
  it("skips at start and when playback runs into intro", () => {
    expect(introSkipTarget(null, 0.2, intro, false)).toBe(30);
    const mid = { t: 60, length: 20 };
    expect(introSkipTarget(59.8, 60.1, mid, false)).toBe(80);
  });
  it("no skip after user seek, outside, near end, or big jump", () => {
    expect(introSkipTarget(null, 0.2, intro, true)).toBeNull();
    expect(introSkipTarget(null, 15, intro, false)).toBeNull();
    expect(introSkipTarget(10, 10.3, intro, false)).toBeNull();
    expect(introSkipTarget(29.6, 29.8, intro, false)).toBeNull();
    const mid = { t: 60, length: 20 };
    expect(introSkipTarget(50, 50 + INTRO_RUN_STEP + 11, mid, false)).toBeNull();
    expect(introSkipTarget(null, 0.2, null, false)).toBeNull();
  });
  it("toggle persisted, default on, storage errors tolerated", () => {
    const store: Record<string, string> = {};
    const st = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) };
    expect(loadIntroSkip(st)).toBe(true);
    saveIntroSkip(false, st);
    expect(store[INTRO_SKIP_KEY]).toBe("0");
    expect(loadIntroSkip(st)).toBe(false);
    const bad = {
      getItem: () => {
        throw new Error("x");
      },
    };
    expect(loadIntroSkip(bad)).toBe(true);
    expect(loadIntroSkip(null)).toBe(true);
  });
});

describe("scrub preview + seekbar + controls", () => {
  it("scrubLeft centers and clamps", () => {
    expect(scrubLeft(100, 40, 300)).toBe(80);
    expect(scrubLeft(5, 40, 300)).toBe(0);
    expect(scrubLeft(299, 40, 300)).toBe(260);
    expect(scrubLeft(10, 400, 300)).toBe(0);
  });
  it("asSpriteMeta validates numbers", () => {
    expect(asSpriteMeta({ cols: 10, frame_w: 160, frame_h: 90, count: 50, interval: 2 })).not.toBeNull();
    expect(asSpriteMeta({ cols: 0, frame_w: 160, frame_h: 90, count: 50, interval: 2 })).toBeNull();
    expect(asSpriteMeta(null)).toBeNull();
  });
  it("spriteFrameRect picks grid cell, clamps index", () => {
    const meta = { cols: 10, frame_w: 160, frame_h: 90, count: 25, interval: 2 };
    expect(spriteFrameRect(meta, 23)).toEqual({ sx: 160, sy: 90, sw: 160, sh: 90 });
    expect(spriteFrameRect(meta, 9999)).toEqual({ sx: 4 * 160, sy: 2 * 90, sw: 160, sh: 90 });
  });
  it("seekFraction clamps, width 0 -> 0", () => {
    expect(seekFraction(50, 0, 200)).toBe(0.25);
    expect(seekFraction(-5, 0, 200)).toBe(0);
    expect(seekFraction(500, 0, 200)).toBe(1);
    expect(seekFraction(50, 0, 0)).toBe(0);
  });
  it("keySeekTarget: arrows/page/home/end, clamped", () => {
    expect(keySeekTarget("ArrowRight", 10, 100, 5)).toBe(15);
    expect(keySeekTarget("ArrowLeft", 2, 100, 5)).toBe(0);
    expect(keySeekTarget("ArrowUp", 98, 100, 5)).toBe(100);
    expect(keySeekTarget("PageDown", 50, 100, 5)).toBe(20);
    expect(keySeekTarget("PageUp", 50, 100, 5)).toBe(80);
    expect(keySeekTarget("Home", 50, 100, 5)).toBe(0);
    expect(keySeekTarget("End", 50, 100, 5)).toBe(100);
    expect(keySeekTarget("a", 50, 100, 5)).toBeNull();
    expect(keySeekTarget("ArrowRight", 50, 0, 5)).toBeNull();
    expect(keySeekTarget("ArrowRight", 50, 100, 0)).toBeNull();
  });
  it("parseVolume", () => {
    expect(parseVolume('{"v":0.5,"m":true}')).toEqual({ v: 0.5, m: true });
    expect(parseVolume('{"v":2}')).toBeNull();
    expect(parseVolume("garbage")).toBeNull();
    expect(parseVolume(null)).toBeNull();
  });
  it("controlsHtml caps hide disjoint controls", () => {
    const full = controlsHtml(icons, { introSkip: true });
    for (const cls of ["ht-pl-play", "ht-pl-time", "ht-pl-mute", "ht-pl-vol", "ht-pl-fs", "ht-pl-introskip"]) expect(full).toContain(cls);
    const live = controlsHtml(icons, { time: false, fullscreen: false });
    expect(live).not.toContain("ht-pl-time");
    expect(live).not.toContain("ht-pl-fs");
    expect(live).not.toContain("ht-pl-introskip");
  });
});

describe("lane + editor markup", () => {
  it("markHtml: span bar with width, no duration -> empty", () => {
    const html = markHtml({ id: 3, t: 10, length: 10, is_intro: true }, 100);
    expect(html).toContain('class="ht-mom-mark intro span"');
    expect(html).toContain('style="left:10.00%;width:10.00%"');
    expect(markHtml({ id: 3, t: 10 }, null)).toBe("");
  });
  it("pillHtml: start/end lollipops; stem handles + end grip in start pill", () => {
    const html = pillHtml();
    expect(html).toContain('class="ht-mom-pin start"');
    expect(html).toContain('class="ht-mom-pin end"');
    expect(html).toContain('class="ht-mom-hit" data-pin="left"');
    expect(html).toContain('class="ht-mom-hit" data-pin="right"');
    expect(html).toContain('class="ht-mom-grip" data-pin="right"');
    expect(html.match(/data-pin=/g)?.length).toBe(3);
    expect(html).toContain("ht-mom-pill-t");
    expect(html.match(/ht-mom-pill"/g)?.length).toBe(2);
  });
  it("bubbleHtml: untagged (even intro/thumb) -> none; text only, no icon, not clickable", () => {
    expect(bubbleHtml({ id: 1, t: 0 })).toBe("");
    expect(bubbleHtml({ id: 1, t: 0, length: 5, is_intro: true })).toBe("");
    const html = bubbleHtml({ id: 1, t: 0, length: 5, is_intro: true, marks: ["a"] });
    expect(html).toContain("<span>a</span>");
    expect(html).not.toContain("<si/>");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("data-t=");
  });
  it("chipHtml: open/editing state + range", () => {
    const html = chipHtml({ id: 2, t: 75, length: 15, marks: ["<a>"] }, icons, { editing: 2, open: null });
    expect(html).toContain("ht-mom-chip editing open");
    expect(html).toContain("1:15-1:30");
    expect(html).toContain("&lt;a&gt;");
  });
  it("editorHtml caps: thumb/intro buttons optional, datalist id", () => {
    const full = editorHtml(icons, { thumb: true, intro: true }, "dl-x");
    expect(full).toContain("ht-mom-ed-thumb");
    expect(full).toContain("ht-mom-ed-intro");
    expect(full).toContain("ht-mom-ed-end");
    expect(full).toContain('list="dl-x"');
    expect(full).toContain('id="dl-x"');
    const bare = editorHtml(icons);
    expect(bare).not.toContain("ht-mom-ed-thumb");
    expect(bare).not.toContain("ht-mom-ed-intro");
  });
});

describe("mark ratings (scene ranking)", () => {
  const ms = [
    { id: 1, t: 30, marks: ["Ski"], mark_ratings: { Ski: 100 } },
    { id: 2, t: 10, marks: ["ski", "Berg"] },
    { id: 3, t: 50, marks: ["Ski"], mark_ratings: { Ski: 0 } },
    { id: 4, t: 5, marks: ["Berg"], mark_ratings: { Berg: 80 } },
    { id: 5, t: 20, marks: ["SKI"] },
  ];
  it("markRating / markScore case-insensitive, default 60", () => {
    expect(markRating(ms[0], "ski")).toBe(100);
    expect(markRating(ms[1], "Ski")).toBeNull();
    expect(markScore(ms[1], "Ski")).toBe(60);
    expect(hasMark(ms[4], "ski")).toBe(true);
  });
  it("rankByMark: best first, ties by time, 0 dropped", () => {
    expect(rankByMark(ms, "Ski").map((m) => m.id)).toEqual([1, 2, 5]);
    expect(rankByMark(ms, "berg").map((m) => m.id)).toEqual([4, 2]);
    expect(rankByMark(ms, "nix")).toEqual([]);
  });
  it("markNames: first spelling, most frequent first", () => {
    expect(markNames(ms)).toEqual(["Ski", "Berg"]);
  });
  it("chipHtml shows focused mark stars", () => {
    const html = chipHtml(ms[0], { ...icons, star: "<s/>" }, { editing: null, open: null, focus: "ski" });
    expect(html).toContain('class="ht-mom-chip-r"');
    expect(html).toContain("<s/>5");
    expect(chipHtml(ms[0], icons, { editing: null, open: null })).not.toContain("ht-mom-chip-r");
  });
});
