import { describe, it, expect } from "vitest";
import {
  cardTagsHtml,
  groupVocabulary,
  isActive,
  parseTagRef,
  suggestTags,
  tagIcon,
  tagPillHtml,
  tagRef,
  tagsFingerprint,
  type Tag,
} from "../src/tags";

const icons = { tag: "<tag/>", bookmark: "<bm/>", folder: "<f/>", film: "<film/>", music: "<mus/>", image: "<img/>", plus: "<p/>", close: "<x/>" };

function tag(over: Partial<Tag> = {}): Tag {
  return { kind: "manual", name: "Urlaub", source: "manual", score: 0, my_vote: 0, count: 1, ...over };
}

describe("tag refs", () => {
  it("parse known kind prefix only", () => {
    expect(parseTagRef("mark:Explosion")).toEqual({ kind: "mark", name: "Explosion" });
    expect(parseTagRef(" Folder : Urlaub ")).toEqual({ kind: "folder", name: "Urlaub" });
    expect(parseTagRef("Film: Teil 2")).toEqual({ kind: null, name: "Film: Teil 2" });
    expect(tagRef("type", "Video")).toBe("type:Video");
  });
  it("isActive: score >= 0", () => {
    expect(isActive({ score: 0 })).toBe(true);
    expect(isActive({ score: -1 })).toBe(false);
  });
  it("tagIcon per kind / media type", () => {
    expect(tagIcon("type", "Audio", icons)).toBe("<mus/>");
    expect(tagIcon("type", "Bild", icons)).toBe("<img/>");
    expect(tagIcon("mark", "x", icons)).toBe("<bm/>");
    expect(tagIcon("weird", "x", icons)).toBe("<tag/>");
  });
});

describe("tagPillHtml", () => {
  it("escapes, marks state, vote + remove buttons", () => {
    const html = tagPillHtml(tag({ name: "<b>", score: 2, my_vote: 1, count: 3 }), icons, { vote: true, remove: true });
    expect(html).toContain("k-manual");
    expect(html).toContain(" up");
    expect(html).toContain("&lt;b&gt;");
    expect(html).not.toContain("<b>");
    expect(html).toContain('class="tag-vote on"');
    expect(html).toContain("tag-x");
    expect(html).toContain('class="tag-n">3<');
  });
  it("inactive greyed; button mode has no nested buttons", () => {
    expect(tagPillHtml(tag({ score: -1 }), icons)).toContain(" off");
    const btn = tagPillHtml(tag(), icons, { button: true, vote: true, remove: true, ref: "manual:Urlaub", cls: "sel" });
    expect(btn.startsWith('<button type="button" class="tag-pill k-manual sel" data-ref="manual:Urlaub"')).toBe(true);
    expect(btn.match(/<button/g)?.length).toBe(1);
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
  it("only confirmed, max + rest count", () => {
    expect(cardTagsHtml([tag({ score: 0 })])).toBe("");
    const html = cardTagsHtml([tag({ name: "A", score: 1 }), tag({ name: "B", score: 2 }), tag({ name: "C", score: 1 })], 2);
    expect(html).toContain(">A<");
    expect(html).toContain(">B<");
    expect(html).not.toContain(">C<");
    expect(html).toContain(">+1<");
  });
  it("fingerprint changes with votes", () => {
    expect(tagsFingerprint([tag()])).not.toBe(tagsFingerprint([tag({ score: 1, my_vote: 1 })]));
    expect(tagsFingerprint(undefined)).toBe("");
  });
});
