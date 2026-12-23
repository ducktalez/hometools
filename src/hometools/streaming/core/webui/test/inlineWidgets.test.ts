import { describe, it, expect } from "vitest";
import { inlineRatingHtml } from "../src/inlineWidgets";

describe("inlineRatingHtml", () => {
  it("read-only -> no buttons", () => {
    const h = inlineRatingHtml(3, false, "F", "E");
    expect(h).not.toContain("<button");
    expect(h.match(/ active"/g)).toHaveLength(3);
  });
  it("editable: rounds, fills, titles", () => {
    const h = inlineRatingHtml(2.6, true, "F", "E");
    expect(h.match(/ active"/g)).toHaveLength(3);
    expect(h).toContain('title="1 Stern"');
    expect(h).toContain('title="2 Sterne"');
    expect(h).toContain(">F</button>");
    expect(h).toContain(">E</button>");
    expect(h).toContain('data-star="5"');
  });
  it("undefined rating -> none active", () => {
    expect(inlineRatingHtml(undefined, true, "F", "E")).not.toContain(" active");
  });
});
