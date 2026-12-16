import { describe, it, expect } from "vitest";
import {
  activeMoment,
  cardHtml,
  esc,
  fmtTime,
  folderOptions,
  layoutBubbles,
  markerPct,
  markersHtml,
  mergeMarks,
  mergeTarget,
  momentTitle,
  neighbour,
  parseFolderValue,
  parseMarks,
  starsHtml,
} from "../src/organizer/format";
import { defaultFilters, parseFilters, serializeFilters, toItemQuery, withTag, withoutTag } from "../src/organizer/filters";
import { itemsUrl, thumbUrl, type Moment, type OrgItem } from "../src/organizer/api";
import { rootsListHtml } from "../src/organizer/roots";
import { clampFloat, FLOAT_MIN_W, modeButton, nextMode, pipApi, playerHtml } from "../src/organizer/player";

const icons = { star: "<s1/>", starEmpty: "<s0/>", image: "<img-ic/>", folder: "<f/>", trash: "<t/>" } as Record<string, string>;

function item(over: Partial<OrgItem> = {}): OrgItem {
  return {
    id: 7,
    root_id: 1,
    rel_path: "Urlaub/<b>clip.mp4",
    title: "<b>clip",
    folder: "Urlaub",
    size: 1,
    mtime: 1,
    duration: 100,
    width: 1920,
    height: 1080,
    rating: 3,
    thumb_at: null,
    thumb_rev: 0,
    preview_rev: 0,
    sprite_rev: 0,
    added_at: 1,
    moments: [],
    rating_in_file: true,
    tags: [],
    ...over,
  };
}

function mom(over: Partial<Moment> = {}): Moment {
  return { id: 1, item_id: 7, t: 0, length: 0, note: "", marks: [], is_thumb: false, is_intro: false, ...over };
}

describe("moment marks", () => {
  it("parseMarks trims, collapses and dedupes case-insensitively", () => {
    expect(parseMarks(" Explosion,  schuss ;explosion\n big   bang ,")).toEqual(["Explosion", "schuss", "big bang"]);
    expect(parseMarks("")).toEqual([]);
    expect(mergeMarks(["Schuss"], ["schuss", "Auto"])).toEqual(["Schuss", "Auto"]);
  });
  it("mergeTarget picks nearest moment within window", () => {
    const ms = [mom({ id: 1, t: 10 }), mom({ id: 2, t: 13 }), mom({ id: 3, t: 30 })];
    expect(mergeTarget(ms, 11.2)?.id).toBe(1);
    expect(mergeTarget(ms, 12.6)?.id).toBe(2);
    expect(mergeTarget(ms, 20)).toBeNull();
  });
  it("activeMoment = latest started within window", () => {
    const ms = [mom({ id: 1, t: 10 }), mom({ id: 2, t: 12 })];
    expect(activeMoment(ms, 9)).toBeNull();
    expect(activeMoment(ms, 11)).toBe(1);
    expect(activeMoment(ms, 13)).toBe(2);
    expect(activeMoment(ms, 16)).toBeNull();
  });
  it("momentTitle lists specials, marks and note", () => {
    expect(momentTitle(mom({ t: 75, is_thumb: true, marks: ["Explosion"], note: "laut" }))).toBe("1:15 Thumbnail, Explosion - laut");
    expect(momentTitle(mom({ t: 5 }))).toBe("0:05");
  });
  it("markersHtml: thumb class + escaped tooltip", () => {
    const html = markersHtml([mom({ t: 10, is_thumb: true, marks: ["<x>"] })], 100);
    expect(html).toContain('class="org-mark thumb"');
    expect(html).toContain("&lt;x&gt;");
  });
  it("markersHtml: span -> bar width, intro class", () => {
    const html = markersHtml([mom({ t: 10, length: 20, is_intro: true })], 100);
    expect(html).toContain('class="org-mark intro span"');
    expect(html).toContain('style="left:10.00%;width:20.00%"');
  });
  it("layoutBubbles stacks overlapping, clamps right edge, hides overflow", () => {
    const slots = layoutBubbles(
      [
        { x: 0, w: 50 },
        { x: 20, w: 50 },
        { x: 100, w: 50 },
        { x: 30, w: 50 },
        { x: 40, w: 50 },
        { x: 190, w: 50 },
      ],
      200,
      3
    );
    expect(slots.map((s) => s.row)).toEqual([0, 1, 0, 2, -1, 1]);
    expect(slots[5].left).toBe(150);
    expect(slots[2].left).toBe(100);
  });
});

describe("format", () => {
  it("fmtTime", () => {
    expect(fmtTime(75)).toBe("1:15");
    expect(fmtTime(3725)).toBe("1:02:05");
    expect(fmtTime(null)).toBe("");
    expect(fmtTime(NaN)).toBe("");
  });
  it("esc", () => {
    expect(esc(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
  });
  it("markerPct clamps, null without duration", () => {
    expect(markerPct(25, 100)).toBe(25);
    expect(markerPct(150, 100)).toBe(100);
    expect(markerPct(5, null)).toBeNull();
  });
  it("starsHtml marks on-stars", () => {
    const html = starsHtml(2, icons);
    expect(html.match(/org-star on/g)?.length).toBe(2);
    expect(html).toContain('data-rating="2"');
  });
  it("cardHtml: placeholder without thumb, escaped title, markers", () => {
    const html = cardHtml(item({ moments: [mom({ t: 50, is_thumb: true })] }), icons);
    expect(html).toContain("<img-ic/>");
    expect(html).not.toContain("<b>clip");
    expect(html).toContain("&lt;b&gt;clip");
    expect(html).toContain('class="org-mark thumb" style="left:50.00%"');
    expect(html).toContain('data-org-preview="7"');
    expect(html).toContain(">1:40<");
  });
  it("cardHtml: thumb url carries revision", () => {
    expect(cardHtml(item({ thumb_rev: 99 }), icons)).toContain('src="/organizer/thumb/7?v=99"');
    expect(thumbUrl(item({ thumb_rev: 99 }))).toBe("/organizer/thumb/7?v=99");
    expect(thumbUrl(item())).toBeNull();
  });
  it("folderOptions nests per root", () => {
    const opts = folderOptions(
      [{ id: 1, path: "D:\\Videos\\Urlaub", source: "cli", count: 3, available: true }],
      [
        { root_id: 1, folder: "a", count: 2 },
        { root_id: 1, folder: "a/b", count: 1 },
        { root_id: 2, folder: "x", count: 1 },
      ]
    );
    expect(opts.map((o) => [o.value, o.label, o.depth])).toEqual([
      ["1:", "Urlaub (3)", 0],
      ["1:a", "a (2)", 1],
      ["1:a/b", "b (1)", 2],
    ]);
  });
  it("parseFolderValue", () => {
    expect(parseFolderValue("3:a/b")).toEqual({ root: 3, folder: "a/b" });
    expect(parseFolderValue("3:")).toEqual({ root: 3, folder: "" });
    expect(parseFolderValue("")).toEqual({ root: null, folder: "" });
  });
  it("neighbour wraps", () => {
    expect(neighbour([1, 2, 3], 3, 1)).toBe(1);
    expect(neighbour([1, 2, 3], 1, -1)).toBe(3);
    expect(neighbour([1, 2, 3], 9, 1)).toBe(1);
    expect(neighbour([], 1, 1)).toBe(-1);
  });
});

describe("filters", () => {
  it("round-trips through the URL", () => {
    const st = { ...defaultFilters(), q: "beach", root: 2, folder: "a/b", min: 4, moments: true, tags: ["mark:Explosion", "Urlaub"], sort: "random", seed: 42 };
    const qs = serializeFilters(st);
    expect(parseFilters(qs)).toEqual(st);
  });
  it("defaults serialize to empty and invalid values fall back", () => {
    expect(serializeFilters(defaultFilters())).toBe("");
    const st = parseFilters("?sort=bogus&min=9&folder=x");
    expect(st.sort).toBe("date");
    expect(st.min).toBe(5);
    expect(st.folder).toBe(""); // folder without root ignored
  });
  it("toItemQuery -> itemsUrl", () => {
    const q = toItemQuery({ ...defaultFilters(), q: " sea ", root: 1, folder: "f", min: 2, moments: true });
    expect(itemsUrl(q)).toBe("/api/organizer/items?q=sea&root=1&folder=f&min_rating=2&has_moments=true&sort=date");
    expect(itemsUrl(toItemQuery(defaultFilters()))).toBe("/api/organizer/items?sort=date");
    expect(itemsUrl(toItemQuery({ ...defaultFilters(), tags: ["mark:Schuss", "Wald"] }))).toContain("tag=mark%3ASchuss&tag=Wald");
  });
  it("legacy mark= becomes mark: tag ref, duplicates dropped", () => {
    expect(parseFilters("?mark=Schuss&tag=mark:schuss&tag=Wald").tags).toEqual(["mark:schuss", "Wald"]);
  });
  it("withTag/withoutTag case-insensitive", () => {
    const st = withTag(withTag(defaultFilters(), "folder:Urlaub"), "folder:urlaub");
    expect(st.tags).toEqual(["folder:Urlaub"]);
    expect(withoutTag(st, "FOLDER:urlaub").tags).toEqual([]);
  });
  it("cardHtml shows only confirmed tags", () => {
    const tag = (name: string, rating: number | null) => ({
      kind: "manual",
      name,
      source: "manual" as const,
      rating,
      effective: rating ?? 60,
      stars: 0,
      scene_rating: null,
      count: 1,
    });
    const html = cardHtml(item({ tags: [tag("Top", 80), tag("Meh", null), tag("Falsch", 0)] }), icons);
    expect(html).toContain("tag-line");
    expect(html).toContain(">Top<");
    expect(html).not.toContain("Meh");
    expect(html).not.toContain("Falsch");
  });
});

describe("roots + player html", () => {
  it("rootsListHtml shows offline + cli and escapes path", () => {
    const html = rootsListHtml([{ id: 4, path: "C:\\<x>", source: "cli", count: 2, available: false }], icons);
    expect(html).toContain('class="offline"');
    expect(html).toContain("CLI");
    expect(html).toContain("C:\\&lt;x&gt;");
    expect(rootsListHtml([], icons)).toContain("Noch keine Ordner");
  });
  it("playerHtml starts hidden with action buttons", () => {
    const html = playerHtml({ ...icons, prev: "", next: "", close: "", bookmark: "" });
    expect(html).toContain('class="org-player" hidden');
    for (const cls of ["org-pl-moment", "org-pl-momrow", "org-pl-pip", "org-pl-dock", "org-pl-resize", "org-pl-mode", "org-pl-close"]) expect(html).toContain(cls);
    expect(html).not.toContain("best");
  });
  it("playerHtml: no native controls, own control bar, lane + editor", () => {
    const html = playerHtml({ ...icons, prev: "", next: "", close: "", bookmark: "" });
    expect(html).not.toMatch(/<video[^>]*controls/);
    for (const cls of ["ht-pl-ctrl", "ht-pl-play", "ht-pl-time", "ht-pl-mute", "ht-pl-vol", "ht-pl-fs", "ht-pl-introskip", "org-pl-lane", "ht-mom-ed", "ht-mom-ed-input", "ht-mom-ed-note", "ht-mom-ed-intro", "ht-pl-scrub", "ht-pl-marks"])
      expect(html).toContain(cls);
    expect(html).toContain('list="org-marks-dl"');
    expect(html).toContain("org-pl-tagin");
    expect(html).not.toContain("org-chip-del");
    expect(html.indexOf("org-pl-moments")).toBeLessThan(html.indexOf("ht-pl-ctrl"));
  });

  it("player modes: F toggles float/overlay, pip/inline -> float", () => {
    expect(nextMode("float")).toBe("overlay");
    expect(nextMode("overlay")).toBe("float");
    expect(nextMode("pip")).toBe("float");
    expect(nextMode("inline")).toBe("float");
    expect(modeButton("float").icon).toBe("fullscreen");
    expect(modeButton("pip")).toEqual({ icon: "shrink", label: "Als Fenster (F)" });
    expect(pipApi({} as Window)).toBeNull();
  });

  it("clampFloat keeps float window inside viewport", () => {
    expect(clampFloat({ x: 100, y: 50, w: 500 }, 300, 1200, 800)).toEqual({ x: 100, y: 50, w: 500 });
    expect(clampFloat({ x: 1000, y: 700, w: 500 }, 300, 1200, 800)).toEqual({ x: 692, y: 492, w: 500 });
    expect(clampFloat({ x: -50, y: -9, w: 100 }, 300, 1200, 800)).toEqual({ x: 8, y: 8, w: FLOAT_MIN_W });
    expect(clampFloat({ x: 0, y: 0, w: 2000 }, 300, 400, 800).w).toBe(384);
    expect(clampFloat({ x: 0, y: 500, w: 500 }, 2000, 1200, 800).y).toBe(8);
  });
});
