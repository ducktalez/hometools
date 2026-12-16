import { describe, it, expect } from "vitest";
import {
  cardTagsHtml,
  groupVocabulary,
  isActive,
  isConfirmed,
  parseTagRef,
  pctToStars,
  starBarHtml,
  starsToPct,
  suggestTags,
  tagIcon,
  tagPillHtml,
  tagRef,
  tagsFingerprint,
  type Tag,
} from "../src/tags";

const icons = {
  tag: "<tag/>",
  bookmark: "<bm/>",
  folder: "<f/>",
  film: "<film/>",
  music: "<mus/>",
  image: "<img/>",
  plus: "<p/>",
  close: "<x/>",
  star: "<s/>",
  starEmpty: "<e/>",
  ban: "<ban/>",
};

function tag(over: Partial<Tag> = {}): Tag {
  return { kind: "manual", name: "Urlaub", source: "manual", rating: null, effective: 60, stars: 3, scene_rating: null, count: 1, ...over };
}

describe("tag refs", () => {
  it("parse known kind prefix only", () => {
    expect(parseTagRef("mark:Explosion")).toEqual({ kind: "mark", name: "Explosion" });
    expect(parseTagRef(" Folder : Urlaub ")).toEqual({ kind: "folder", name: "Urlaub" });
    expect(parseTagRef("Film: Teil 2")).toEqual({ kind: null, name: "Film: Teil 2" });
    expect(tagRef("type", "Video")).toBe("type:Video");
  });
  it("isActive: effective > 0; confirmed from 4/5", () => {
    expect(isActive({ effective: 60 })).toBe(true);
    expect(isActive({ effective: 0 })).toBe(false);
    expect(isConfirmed({ rating: 80, scene_rating: null })).toBe(true);
    expect(isConfirmed({ rating: null, scene_rating: 100 })).toBe(true);
    expect(isConfirmed({ rating: 60, scene_rating: null })).toBe(false);
  });
  it("star scale helpers (half up, clamp)", () => {
    expect(pctToStars(60)).toBe(3);
    expect(pctToStars(50)).toBe(3);
    expect(pctToStars(49)).toBe(2);
    expect(pctToStars(70, 10)).toBe(7);
    expect(pctToStars(150)).toBe(5);
    expect(starsToPct(4)).toBe(80);
    expect(starsToPct(7, 10)).toBe(70);
    expect(starsToPct(9)).toBe(100);
  });
  it("tagIcon per kind / media type", () => {
    expect(tagIcon("type", "Audio", icons)).toBe("<mus/>");
    expect(tagIcon("type", "Bild", icons)).toBe("<img/>");
    expect(tagIcon("mark", "x", icons)).toBe("<bm/>");
    expect(tagIcon("weird", "x", icons)).toBe("<tag/>");
  });
});

describe("tagPillHtml", () => {
  it("escapes, marks state, stars + ban + remove buttons", () => {
    const html = tagPillHtml(tag({ name: "<b>", rating: 80, effective: 80, stars: 4, count: 3 }), icons, { rate: true, remove: true });
    expect(html).toContain("k-manual");
    expect(html).toContain(" up");
    expect(html).toContain("&lt;b&gt;");
    expect(html).not.toContain("<b>");
    expect(html.match(/class="tag-star on"/g)?.length).toBe(4);
    expect(html).toContain('data-star="5"');
    expect(html).not.toContain("tag-stars dim");
    expect(html).toContain('class="tag-ban"');
    expect(html).toContain("tag-x");
    expect(html).toContain('class="tag-n">3<');
  });
  it("unrated = dim default stars; veto greyed + ban on", () => {
    expect(tagPillHtml(tag(), icons, { rate: true })).toContain("tag-stars dim");
    const off = tagPillHtml(tag({ rating: 0, effective: 0, stars: 0 }), icons, { rate: true });
    expect(off).toContain(" off");
    expect(off).toContain('class="tag-ban on"');
    expect(off).not.toContain("tag-star on");
  });
  it("button mode has no nested buttons", () => {
    const btn = tagPillHtml(tag(), icons, { button: true, rate: true, remove: true, ref: "manual:Urlaub", cls: "sel" });
    expect(btn.startsWith('<button type="button" class="tag-pill k-manual sel" data-ref="manual:Urlaub"')).toBe(true);
    expect(btn.match(/<button/g)?.length).toBe(1);
  });
  it("starBarHtml: filled count + custom class", () => {
    const bar = starBarHtml(2, icons, "x-star", { scale: 3 });
    expect(bar.match(/<button/g)?.length).toBe(3);
    expect(bar.match(/x-star on/g)?.length).toBe(2);
    expect(bar).toContain("<e/>");
  });
});

describe("vocabulary helpers", () => {
  const vocab = [
    { kind: "folder", name: "Urlaub", count: 5 },
    { kind: "mark", name: "Explosion", count: 2 },
    { kind: "mark", name: "Schuss", count: 4 },
    { kind: "custom", name: "x", count: 1 },
    { kind: "type", name: "Video", count: 9 },
  ];
  it("groupVocabulary: kind order, count sort, limit + more", () => {
    const g = groupVocabulary(vocab, 1);
    expect(g.map((x) => x.kind)).toEqual(["mark", "folder", "type", "custom"]);
    expect(g[0].items.map((v) => v.name)).toEqual(["Schuss"]);
    expect(g[0].more).toBe(1);
    expect(g[0].label).toBe("Marken");
  });
  it("suggestTags: prefix first, skip selected", () => {
    expect(suggestTags(vocab, "s").map((v) => v.name)).toEqual(["Schuss", "Explosion"]);
    expect(suggestTags(vocab, "s", ["mark:schuss"]).map((v) => v.name)).toEqual(["Explosion"]);
  });
});

describe("card tags", () => {
  it("only confirmed (>= 4/5, item or scene), best first, max + rest count", () => {
    expect(cardTagsHtml([tag()])).toBe("");
    expect(cardTagsHtml([tag({ rating: 0, effective: 0, scene_rating: 100 })])).toBe("");
    const html = cardTagsHtml(
      [tag({ name: "A", rating: 80, effective: 80 }), tag({ name: "B", rating: 100, effective: 100 }), tag({ name: "C", scene_rating: 80, effective: 80 })],
      2
    );
    expect(html.indexOf(">B<")).toBeLessThan(html.indexOf(">A<"));
    expect(html).toContain(">A<");
    expect(html).not.toContain(">C<");
    expect(html).toContain(">+1<");
  });
  it("fingerprint changes with ratings", () => {
    expect(tagsFingerprint([tag()])).not.toBe(tagsFingerprint([tag({ rating: 80, effective: 80 })]));
    expect(tagsFingerprint([tag()])).not.toBe(tagsFingerprint([tag({ scene_rating: 100, effective: 100 })]));
    expect(tagsFingerprint(undefined)).toBe("");
  });
});
