import { describe, it, expect } from "vitest";
import { cardHtml, esc, fmtTime, folderOptions, markerPct, neighbour, parseFolderValue, starsHtml } from "../src/organizer/format";
import { defaultFilters, parseFilters, serializeFilters, toItemQuery } from "../src/organizer/filters";
import { itemsUrl, thumbUrl, type OrgItem } from "../src/organizer/api";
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
    added_at: 1,
    moments: [],
    rating_in_file: true,
    ...over,
  };
}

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
    const html = cardHtml(item({ moments: [{ id: 1, item_id: 7, t: 50, label: "", is_best: true }] }), icons);
    expect(html).toContain("<img-ic/>");
    expect(html).not.toContain("<b>clip");
    expect(html).toContain("&lt;b&gt;clip");
    expect(html).toContain('class="org-mark best" style="left:50.00%"');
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
    const st = { ...defaultFilters(), q: "beach", root: 2, folder: "a/b", min: 4, moments: true, sort: "random", seed: 42 };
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
    for (const cls of ["org-pl-moment", "org-pl-best", "org-pl-thumb", "org-pl-pip", "org-pl-dock", "org-pl-resize", "org-pl-mode", "org-pl-close"]) expect(html).toContain(cls);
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
